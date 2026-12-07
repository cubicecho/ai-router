import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerError, createApp } from '../../server/app.ts';
import type { ProxySettings } from '../../server/defaults.ts';
import { readOperationCatalogue } from '../../server/operations.ts';
import { bodyOf, fakeUpstreams, operationDir, type Served, serve, testConfig } from './helpers.ts';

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
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

/** A body twice the door's 1 MB limit. */
const OVERSIZED_BYTES = 2 * 1024 * 1024;

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json' } });

describe('the upstream door', () => {
  it("sends the server's own document, with the upstream's credential, and relays the answer", async () => {
    const { url, sent } = await start(() => json({ data: { agents: [] } }));
    const response = await post(
      url,
      'agent-router',
      {
        operationName: 'Agents',
        variables: {},
        // Whatever the browser sends as a query is never read.
        query: '{ secrets }',
      },
      { cookie: 'ai_router_session=x', authorization: 'Bearer browser' },
    );
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ data: { agents: [] } });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('http://agents.test/graphql');
    expect(sent[0]?.headers.authorization).toBe('Bearer agent-token');
    expect(sent[0]?.headers.cookie).toBeUndefined();
    const body = sent[0]?.body as { query: string; operationName: string };
    expect(body.operationName).toBe('Agents');
    expect(body.query).toContain('fragment AgentRow');
    expect(body.query).not.toContain('secrets');
  });

  it("keeps the path of an upstream's base URL", async () => {
    const { url, sent } = await start(() => json({ data: {} }), { AGENT_ROUTER_URL: 'http://host.test/agents/' });

    await post(url, 'agent-router', { operationName: 'Agents' });
    await fetch(`${url}/api/upstreams`);

    expect(sent.map((request) => request.url)).toEqual([
      'http://host.test/agents/graphql',
      'http://host.test/agents/healthz',
      'http://models.test/healthz',
      'http://tools.test/healthz',
    ]);
  });

  it("sends mcp-router's key as x-api-key, and nothing to llm-router when it has none", async () => {
    const { url, sent } = await start(() => json({ data: {} }));
    await post(url, 'mcp-router', { operationName: 'Servers' });
    await post(url, 'llm-router', { operationName: 'Pools' });
    expect(sent[0]?.headers['x-api-key']).toBe('mcp-key');
    expect(sent[1]?.headers.authorization).toBeUndefined();
    expect(sent[1]?.headers['x-api-key']).toBeUndefined();
  });

  it("refuses an operation that isn't one of that upstream's, and never calls it", async () => {
    const { url, sent } = await start(() => json({ data: {} }));
    const wrongUpstream = await post(url, 'llm-router', { operationName: 'Agents' });
    expect(wrongUpstream.status).toBe(400);
    expect((await bodyOf(wrongUpstream)).errors[0].extensions.code).toBe('UNKNOWN_OPERATION');
    const noName = await post(url, 'agent-router', { query: '{ agents { id } }' });
    expect(noName.status).toBe(400);
    const noUpstream = await post(url, 'nope', { operationName: 'Agents' });
    expect(noUpstream.status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it('answers 503 for an upstream this deployment does not name', async () => {
    const { url } = await start(() => json({ data: {} }), { LLM_ROUTER_URL: '' });
    const response = await post(url, 'llm-router', { operationName: 'Pools' });
    expect(response.status).toBe(503);
    expect((await bodyOf(response)).errors[0].message).toContain('LLM_ROUTER_URL');
  });

  it('answers 502 when the upstream cannot be reached or answers no GraphQL', async () => {
    const down = await start(() => {
      throw new TypeError('fetch failed');
    });
    const unreachable = await post(down.url, 'mcp-router', { operationName: 'Servers' });
    expect(unreachable.status).toBe(502);
    expect((await bodyOf(unreachable)).errors[0].extensions.code).toBe('UPSTREAM_FAILED');
    await served?.close();
    const html = await start(() => new Response('<html>', { status: 404, headers: { 'content-type': 'text/html' } }));
    expect((await post(html.url, 'mcp-router', { operationName: 'Servers' })).status).toBe(502);
  });

  it("logs a call that failed, and tells the browser nothing of the upstream's address", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { url } = await start(() => {
      throw new TypeError('connect ECONNREFUSED http://tools.test:3100');
    });

    const response = await post(url, 'mcp-router', { operationName: 'Servers' });

    expect(response.status).toBe(502);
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
          { headers: { 'content-type': 'application/json' } },
        ),
      {},
      { requestTimeoutSeconds: 0.02 },
    );

    const response = await post(url, 'llm-router', { operationName: 'Pools' });

    expect(response.status).toBe(504);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe('UPSTREAM_FAILED');
  });

  it('streams a subscription through as server-sent events', async () => {
    const { url, sent } = await start(
      () =>
        new Response('event: next\ndata: {"data":{"runEvents":{"seq":1}}}\n\nevent: complete\ndata:\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    );
    const response = await post(url, 'agent-router', { operationName: 'RunEvents', variables: { runId: 'r' } });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(await response.text()).toContain('"seq":1');
    expect(sent[0]?.headers.accept).toBe('text/event-stream');
  });

  it('refuses everyone without a session when the network is not trusted', async () => {
    const { url, sent } = await start(() => json({ data: {} }), {
      SECURE_LOCAL_NET: '',
      OIDC_ISSUER: 'https://id.test',
      OIDC_CLIENT_ID: 'ai-router',
      OIDC_CLIENT_SECRET: 'shh',
      SESSION_SECRET: 'b'.repeat(64),
    });
    const response = await post(url, 'agent-router', { operationName: 'Agents' });
    expect(response.status).toBe(401);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe('UNAUTHENTICATED');
    expect((await fetch(`${url}/api/upstreams`)).status).toBe(401);
    expect(sent).toHaveLength(0);
  });
});

describe('an error no route handles', () => {
  it.each([
    { name: 'malformed JSON', body: '{"operationName":', status: 400 },
    {
      name: 'a body over the limit',
      body: JSON.stringify({ operationName: 'x'.repeat(OVERSIZED_BYTES) }),
      status: 413,
    },
  ])('refuses $name as GraphQL with BAD_REQUEST', async ({ body, status }) => {
    const { url, sent } = await start(() => json({ data: {} }));

    const response = await fetch(`${url}/api/agent-router/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

    expect(response.status).toBe(status);
    expect((await bodyOf(response)).errors[0].extensions.code).toBe('BAD_REQUEST');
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

    expect(response.status).toBe(500);
    const body = await bodyOf(response);
    expect(body.errors[0].extensions.code).toBe('INTERNAL_SERVER_ERROR');
    expect(JSON.stringify(body)).not.toContain('agents.test');
    expect(logged).toHaveBeenCalledWith(expect.any(String), expect.any(Error));
  });
});

describe('the upstream status', () => {
  it('says which upstreams answer, and never their address or credential', async () => {
    const { url } = await start(
      (request) =>
        request.url.startsWith('http://agents.test') ? json({ ok: true, version: '1.2.3' }) : json({}, { status: 503 }),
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
});

describe('health', () => {
  it('answers ok with the version', async () => {
    const { url } = await start(() => json({}));
    expect(await (await fetch(`${url}/healthz`)).json()).toEqual({ ok: true, version: '0.0.0-test' });
  });
});
