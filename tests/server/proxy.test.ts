import { HttpStatus } from '@cubicecho/server-kit/http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerError, createApp } from '../../server/app.ts';
import { SESSION_COOKIE } from '../../server/auth.ts';
import type { ProxySettings } from '../../server/defaults.ts';
import { ErrorCode } from '../../server/errors.ts';
import { readOperationCatalogue } from '../../server/operations.ts';
import { ExtraHttpStatus, MediaType } from '../../server/vocabulary.ts';
import {
  bodyOf,
  fakeUpstreams,
  jsonResponse,
  operationDir,
  removeOperationDirs,
  type Served,
  serve,
  testConfig,
} from './helpers.ts';

const OPERATIONS = {
  'agent-router/agents.graphql':
    'query Agents { agents { ...AgentRow } }\nfragment AgentRow on Agent { id name }\nsubscription RunEvents($runId: UUID!) { runEvents(runId: $runId) { seq } }',
  'llm-router/pools.graphql': 'query Pools { pools { id } }',
  'mcp-router/servers.graphql': 'query Servers { servers { id } }',
};

let served: Served | null = null;
afterEach(async () => {
  await served?.close();
  served = null;
  await removeOperationDirs();
  vi.restoreAllMocks();
});

/**
 * Serves the app over fake upstreams.
 *
 * @param answer - How the upstreams answer.
 * @param env - Configuration beside the test defaults.
 * @param proxySettings - The door's limits, where the test sets them.
 * @returns The app's origin and what reached the upstreams.
 */
async function start(
  answer: Parameters<typeof fakeUpstreams>[0],
  env: NodeJS.ProcessEnv = {},
  proxySettings: Partial<ProxySettings> = {},
) {
  const upstreams = fakeUpstreams(answer);
  const operations = await readOperationCatalogue(await operationDir(OPERATIONS));
  const { app } = createApp({
    config: testConfig(env),
    operations,
    version: '0.0.0-test',
    fetch: upstreams.fetch,
    proxySettings,
  });
  served = await serve(app);
  return { url: served.url, sent: upstreams.sent };
}

/**
 * Posts to the door.
 *
 * @param url - The app's origin.
 * @param upstream - The upstream in the path.
 * @param body - The body.
 * @param headers - Headers beside the content type.
 * @returns The response.
 */
function post(url: string, upstream: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${url}/api/${upstream}/graphql`, {
    method: 'POST',
    headers: { 'content-type': MediaType.Json, ...headers },
    body: JSON.stringify(body),
  });
}

/**
 * Posts agent-router's `Agents` as a browser that also sends a query, a cookie and its own credential.
 *
 * @param url - The app's origin.
 * @returns The response.
 */
function postAgentsWithBrowserExtras(url: string) {
  return post(
    url,
    'agent-router',
    { operationName: 'Agents', variables: {}, query: '{ secrets }' },
    { cookie: `${SESSION_COOKIE}=x`, authorization: 'Bearer browser' },
  );
}

/** A body twice the door's 1 MB limit. */
const OVERSIZED_BYTES = 2 * 1024 * 1024;

/** The environment of a deployment that signs people in through a provider, so nobody is trusted by network. */
const PROVIDER_ENV = {
  SECURE_LOCAL_NET: '',
  OIDC_ISSUER: 'https://id.test',
  OIDC_CLIENT_ID: 'ai-router',
  OIDC_CLIENT_SECRET: 'shh',
  SESSION_SECRET: 'b'.repeat(64),
};

describe('the upstream door', () => {
  it("relays the upstream's answer as it came", async () => {
    const { url } = await start(() => jsonResponse({ data: { agents: [] } }));

    const response = await postAgentsWithBrowserExtras(url);

    expect(response.status).toBe(HttpStatus.Ok);
    expect(await bodyOf(response)).toEqual({ data: { agents: [] } });
  });

  it("sends the server's own document, and never the browser's query", async () => {
    const { url, sent } = await start(() => jsonResponse({ data: { agents: [] } }));

    await postAgentsWithBrowserExtras(url);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('http://agents.test/graphql');
    expect(sent[0]?.body).toMatchObject({
      operationName: 'Agents',
      query: expect.stringContaining('fragment AgentRow'),
    });
    expect(JSON.stringify(sent[0]?.body)).not.toContain('secrets');
  });

  it("sends the upstream's credential, and never the browser's cookie or credential", async () => {
    const { url, sent } = await start(() => jsonResponse({ data: { agents: [] } }));

    await postAgentsWithBrowserExtras(url);

    expect(sent[0]?.headers.authorization).toBe('Bearer agent-token');
    expect(sent[0]?.headers.cookie).toBeUndefined();
  });

  it("keeps the path of an upstream's base URL", async () => {
    const { url, sent } = await start(() => jsonResponse({ data: {} }), {
      AGENT_ROUTER_URL: 'http://host.test/agents/',
    });

    await post(url, 'agent-router', { operationName: 'Agents' });

    expect(sent.map((request) => request.url)).toEqual(['http://host.test/agents/graphql']);
  });

  it("sends mcp-router's key as x-api-key", async () => {
    const { url, sent } = await start(() => jsonResponse({ data: {} }));

    await post(url, 'mcp-router', { operationName: 'Servers' });

    expect(sent[0]?.headers['x-api-key']).toBe('mcp-key');
  });

  it('sends no credential to llm-router when it has none', async () => {
    const { url, sent } = await start(() => jsonResponse({ data: {} }));

    await post(url, 'llm-router', { operationName: 'Pools' });

    expect(sent[0]?.headers.authorization).toBeUndefined();
    expect(sent[0]?.headers['x-api-key']).toBeUndefined();
  });

  it.each([
    {
      name: "another upstream's operation",
      upstream: 'llm-router',
      body: { operationName: 'Agents' },
      status: HttpStatus.BadRequest,
      code: ErrorCode.UnknownOperation,
    },
    {
      name: 'a query with no operation name',
      upstream: 'agent-router',
      body: { query: '{ agents { id } }' },
      status: HttpStatus.BadRequest,
      code: ErrorCode.UnknownOperation,
    },
    {
      name: 'an upstream that does not exist',
      upstream: 'nope',
      body: { operationName: 'Agents' },
      status: HttpStatus.NotFound,
      code: ErrorCode.NotFound,
    },
  ])('refuses $name with $code, and never calls an upstream', async ({ upstream, body, status, code }) => {
    const { url, sent } = await start(() => jsonResponse({ data: {} }));

    const response = await post(url, upstream, body);

    expect(response.status).toBe(status);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe(code);
    expect(sent).toHaveLength(0);
  });

  it('answers 503 for an upstream this deployment does not name', async () => {
    const { url } = await start(() => jsonResponse({ data: {} }), { LLM_ROUTER_URL: '' });

    const response = await post(url, 'llm-router', { operationName: 'Pools' });

    expect(response.status).toBe(HttpStatus.ServiceUnavailable);
    expect((await bodyOf(response)).errors[0].message).toContain('LLM_ROUTER_URL');
  });

  it('answers 502 when the upstream cannot be reached', async () => {
    const { url } = await start(() => {
      throw new TypeError('fetch failed');
    });

    const response = await post(url, 'mcp-router', { operationName: 'Servers' });

    expect(response.status).toBe(ExtraHttpStatus.BadGateway);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe(ErrorCode.UpstreamFailed);
  });

  it('answers 502 when the upstream answers no GraphQL', async () => {
    const { url } = await start(
      () => new Response('<html>', { status: HttpStatus.NotFound, headers: { 'content-type': 'text/html' } }),
    );

    const response = await post(url, 'mcp-router', { operationName: 'Servers' });

    expect(response.status).toBe(ExtraHttpStatus.BadGateway);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe(ErrorCode.UpstreamFailed);
  });

  it("logs a call that failed, and tells the browser nothing of the upstream's address", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { url } = await start(() => {
      throw new TypeError('connect ECONNREFUSED http://tools.test:3100');
    });

    const response = await post(url, 'mcp-router', { operationName: 'Servers' });

    expect(response.status).toBe(ExtraHttpStatus.BadGateway);
    expect(JSON.stringify(await bodyOf(response))).not.toContain('tools.test');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('mcp-router Servers'), expect.any(TypeError));
  });

  it("answers 504 in the door's format when the time limit passes while the answer is read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { url } = await start(
      ({ signal }) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"data":'));
              signal?.addEventListener('abort', () => controller.error(signal.reason));
            },
          }),
          { headers: { 'content-type': MediaType.Json } },
        ),
      {},
      { requestTimeoutSeconds: 0.02 },
    );

    const response = await post(url, 'llm-router', { operationName: 'Pools' });

    expect(response.status).toBe(ExtraHttpStatus.GatewayTimeout);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe(ErrorCode.UpstreamFailed);
  });

  it('streams a subscription through as server-sent events', async () => {
    const { url, sent } = await start(
      () =>
        new Response('event: next\ndata: {"data":{"runEvents":{"seq":1}}}\n\nevent: complete\ndata:\n\n', {
          headers: { 'content-type': MediaType.EventStream },
        }),
    );

    const response = await post(url, 'agent-router', { operationName: 'RunEvents', variables: { runId: 'r' } });

    expect(response.headers.get('content-type')).toContain(MediaType.EventStream);
    expect(await response.text()).toContain('"seq":1');
    expect(sent[0]?.headers.accept).toBe(MediaType.EventStream);
  });

  it('refuses a call without a session when the network is not trusted', async () => {
    const { url, sent } = await start(() => jsonResponse({ data: {} }), PROVIDER_ENV);

    const response = await post(url, 'agent-router', { operationName: 'Agents' });

    expect(response.status).toBe(ExtraHttpStatus.Unauthorized);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe(ErrorCode.Unauthenticated);
    expect(sent).toHaveLength(0);
  });
});

describe('an error no route handles', () => {
  it.each([
    { name: 'malformed JSON', body: '{"operationName":', status: HttpStatus.BadRequest },
    {
      name: 'a body over the limit',
      body: JSON.stringify({ operationName: 'x'.repeat(OVERSIZED_BYTES) }),
      status: HttpStatus.PayloadTooLarge,
    },
  ])('refuses $name as GraphQL with BAD_REQUEST', async ({ body, status }) => {
    const { url, sent } = await start(() => jsonResponse({ data: {} }));

    const response = await fetch(`${url}/api/agent-router/graphql`, {
      method: 'POST',
      headers: { 'content-type': MediaType.Json },
      body,
    });

    expect(response.status).toBe(status);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe(ErrorCode.BadRequest);
    expect(sent).toHaveLength(0);
  });

  it('answers a thrown handler as GraphQL with INTERNAL_SERVER_ERROR, and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = express();
    app.get('/boom', async () => {
      throw new Error('http://agents.test said no');
    });
    app.use(answerError);
    served = await serve(app);

    const response = await fetch(`${served.url}/boom`);

    expect(response.status).toBe(HttpStatus.InternalServerError);
    const body = await bodyOf(response);
    expect(body.errors[0].extensions.code).toBe(ErrorCode.InternalServerError);
    expect(JSON.stringify(body)).not.toContain('agents.test');
    expect(logged).toHaveBeenCalledWith(expect.any(String), expect.any(Error));
  });
});

describe('the upstream status', () => {
  it('says which upstreams answer, and never their address or credential', async () => {
    const { url } = await start(
      (request) =>
        request.url.startsWith('http://agents.test')
          ? jsonResponse({ ok: true, version: '1.2.3' })
          : jsonResponse({}, { status: HttpStatus.ServiceUnavailable }),
      { MCP_ROUTER_URL: '' },
    );

    const body = await (await fetch(`${url}/api/upstreams`)).json();

    expect(body).toEqual([
      expect.objectContaining({
        id: 'agent-router',
        configured: true,
        reachable: true,
        version: '1.2.3',
        credentialSet: true,
      }),
      expect.objectContaining({ id: 'llm-router', configured: true, reachable: false, credentialSet: false }),
      expect.objectContaining({ id: 'mcp-router', configured: false, reachable: false }),
    ]);
    const text = JSON.stringify(body);
    expect(text).not.toContain('agents.test');
    expect(text).not.toContain('agent-token');
  });

  it("keeps the path of an upstream's base URL", async () => {
    const { url, sent } = await start(() => jsonResponse({}), { AGENT_ROUTER_URL: 'http://host.test/agents/' });

    await fetch(`${url}/api/upstreams`);

    expect(sent.map((request) => request.url)).toEqual([
      'http://host.test/agents/healthz',
      'http://models.test/healthz',
      'http://tools.test/healthz',
    ]);
  });

  it('refuses anyone without a session when the network is not trusted', async () => {
    const { url, sent } = await start(() => jsonResponse({}), PROVIDER_ENV);

    const response = await fetch(`${url}/api/upstreams`);

    expect(response.status).toBe(ExtraHttpStatus.Unauthorized);
    expect(sent).toHaveLength(0);
  });
});

describe('health', () => {
  it('answers ok with the version', async () => {
    const { url } = await start(() => jsonResponse({}));

    const response = await fetch(`${url}/healthz`);

    expect(await response.json()).toEqual({ ok: true, version: '0.0.0-test' });
  });
});
