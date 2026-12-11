import { createServer, request as httpRequest, type Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express from 'express';
import { providers } from '../../server/db/tables/providers.ts';
import { createModelsDoor, MODELS_PATH } from '../../server/models/door.ts';
import { createPoolBalancer } from '../../server/pools/balancer.ts';
import { createModelLists } from '../../server/providers/model-lists.ts';
import { createUsageLog, type UsageLog } from '../../server/usage/log.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../helpers.ts';
import {
  FAKE_LOADED_MODEL,
  FAKE_PROVIDER_KEY,
  FAKE_PROVIDER_MODELS,
  FAKE_SERVED_WINDOW,
  FAKE_STREAM_CHUNKS,
  FAKE_USAGE_CHUNK,
  type FakeProvider,
  startFakeProvider,
} from './fake-provider.ts';

/** How long the door waits for a provider's model list in these tests, so a silent one is left out quickly. */
const LIST_TIMEOUT_SECONDS = 0.2;

describe('the models door, /v1', () => {
  const box = createTestBox();
  let db: TestDb;
  let provider: FakeProvider;
  let llama: FakeProvider;
  let silent: Server;
  let silentUrl: string;
  let server: Server;
  let base: string;
  let usage: UsageLog;

  /**
   * Posts a call to the door.
   *
   * @param path - The path under `/v1`.
   * @param body - The body.
   * @returns The response.
   */
  const post = (path: string, body: unknown): Promise<Response> =>
    fetch(`${base}/v1/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  /**
   * Posts a chat call to the door.
   *
   * @param body - The body.
   * @returns The response.
   */
  const chat = (body: unknown): Promise<Response> => post('chat/completions', body);

  /**
   * Posts to the door with the path written as it is, dot segments and all, which fetch would resolve away.
   *
   * @param rawPath - The request target, such as `/v1/../models`.
   * @returns The status the door answered with.
   */
  const postRaw = (rawPath: string): Promise<number | undefined> =>
    new Promise((resolve, reject) => {
      const { hostname, port } = new URL(base);
      const headers = { 'content-type': 'application/json' };
      const sent = httpRequest({ hostname, port, path: rawPath, method: 'POST', headers });
      sent.on('response', (answer) => {
        answer.resume();
        resolve(answer.statusCode);
      });
      sent.on('error', reject);
      sent.end(JSON.stringify({ model: 'ollama/qwen3:32b' }));
    });

  beforeAll(async () => {
    db = await createTestDb();
    provider = await startFakeProvider();
    llama = await startFakeProvider({ llamaCpp: true });
    // A provider that takes every call and never answers.
    silent = createServer(() => undefined).listen(0, '127.0.0.1');
    await new Promise((resolve) => silent.once('listening', resolve));
    silentUrl = `http://127.0.0.1:${portOf(silent)}/v1`;
    const modelLists = createModelLists(box, { timeoutSeconds: LIST_TIMEOUT_SECONDS });
    usage = createUsageLog(db);
    const app = express().use(
      MODELS_PATH,
      createModelsDoor({ db, box, modelLists, usage, pools: createPoolBalancer() }),
    );
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    silent.closeAllConnections();
    await new Promise((resolve) => silent.close(resolve));
    await provider.close();
    await llama.close();
    await closeTestDb(db);
  });
  beforeEach(async () => {
    // The last test's counts are written before the tables are emptied.
    await usage.settle();
    await resetTestDb(db);
    provider.calls.length = 0;
    provider.headers.length = 0;
    provider.gets.length = 0;
    llama.gets.length = 0;
    llama.headers.length = 0;
    await db
      .insert(providers)
      .values({ name: 'ollama', baseUrl: `${provider.baseUrl}/`, apiKeySealed: box.seal(FAKE_PROVIDER_KEY) });
  });

  it("lists every provider's models as <provider>/<model>, owned by the provider", async () => {
    await db
      .insert(providers)
      .values({ name: 'lab', baseUrl: provider.baseUrl, apiKeySealed: box.seal(FAKE_PROVIDER_KEY) });
    const response = await fetch(`${base}/v1/models`);
    expect(response.status).toBe(HttpStatus.Ok);
    const listed = (providerName: string) =>
      FAKE_PROVIDER_MODELS.map((model) => ({
        id: `${providerName}/${model}`,
        object: 'model',
        created: 0,
        owned_by: providerName,
      }));
    expect(await response.json()).toEqual({ object: 'list', data: [...listed('lab'), ...listed('ollama')] });
  });

  it('leaves out a provider that refuses its key or does not answer in time', async () => {
    await db.insert(providers).values([
      { name: 'badkey', baseUrl: provider.baseUrl, apiKeySealed: box.seal('wrong') },
      { name: 'silent', baseUrl: silentUrl },
    ]);
    const response = await fetch(`${base}/v1/models`);
    expect(response.status).toBe(HttpStatus.Ok);
    const { data } = (await response.json()) as { data: Array<{ id: string }> };
    expect(data.map(({ id }) => id)).toEqual(FAKE_PROVIDER_MODELS.map((model) => `ollama/${model}`));
  });

  it('forwards a call with the bare model and the key, and relays the answer and its retry headers', async () => {
    const response = await chat({ model: 'ollama/qwen3:32b', messages: [{ role: 'user', content: 'hi' }] });
    expect(response.status).toBe(HttpStatus.Ok);
    expect(await response.json()).toMatchObject({ choices: [{ message: { content: 'You asked qwen3:32b.' } }] });
    expect(response.headers.get('retry-after')).toBe('3');
    expect(response.headers.get('x-ratelimit-remaining-requests')).toBe('9');
    expect(response.headers.get('x-provider-secret')).toBeNull();
    expect(provider.calls).toEqual([
      {
        path: '/v1/chat/completions',
        authorization: `Bearer ${FAKE_PROVIDER_KEY}`,
        body: { model: 'qwen3:32b', messages: [{ role: 'user', content: 'hi' }] },
      },
    ]);
  });

  it('passes a stream through untouched, its chunks in order and the usage chunk the door asked for with them', async () => {
    const response = await chat({ model: 'ollama/qwen3:32b', stream: true, messages: [] });
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('x-ratelimit-remaining-tokens')).toBe('42');
    const events = [...FAKE_STREAM_CHUNKS, FAKE_USAGE_CHUNK].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`);
    expect(await response.text()).toBe(`${events.join('')}data: [DONE]\n\n`);
    expect(provider.calls[0]?.body).toEqual({
      model: 'qwen3:32b',
      stream: true,
      messages: [],
      stream_options: { include_usage: true },
    });
  });

  it('forwards any model of a provider, listed or not', async () => {
    const response = await chat({ model: 'ollama/llama3:8b', messages: [] });
    expect(response.status).toBe(HttpStatus.Ok);
    expect(provider.calls[0]?.body).toEqual({ model: 'llama3:8b', messages: [] });
  });

  it.each([
    ['a bare name', 'agent'],
    ['a workspace and runner', 'work/qwen'],
    ['an empty model after the provider', 'ollama/'],
  ])('answers model_not_found for %s, and calls no provider', async (_case, model) => {
    const response = await chat({ model, messages: [] });
    expect(response.status).toBe(HttpStatus.NotFound);
    expect(await response.json()).toMatchObject({ error: { code: 'model_not_found', param: 'model' } });
    expect(provider.calls).toEqual([]);
  });

  it('refuses a body with no model', async () => {
    const response = await chat({ messages: [] });
    expect(response.status).toBe(HttpStatus.BadRequest);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_request', param: 'model' } });
  });

  it.each([
    ['embeddings', { model: 'ollama/nomic-embed-text', input: 'hi' }],
    ['responses', { model: 'ollama/qwen3:32b', input: 'hi' }],
    ['completions', { model: 'ollama/qwen3:32b', prompt: 'hi' }],
  ])('forwards POST /v1/%s to the same path at the provider, with the bare model', async (path, body) => {
    const response = await post(path, body);
    expect(response.status).toBe(HttpStatus.Ok);
    expect(response.headers.get('x-ratelimit-remaining-requests')).toBe('8');
    const bareModel = body.model.slice('ollama/'.length);
    expect(await response.json()).toEqual({ object: 'echo', path: `/v1/${path}`, model: bareModel });
    expect(provider.calls).toEqual([
      { path: `/v1/${path}`, authorization: `Bearer ${FAKE_PROVIDER_KEY}`, body: { ...body, model: bareModel } },
    ]);
  });

  it('passes the query on with the path', async () => {
    const response = await post('responses?api-version=2', { model: 'ollama/qwen3:32b' });
    expect(response.status).toBe(HttpStatus.Ok);
    expect(provider.calls[0]?.path).toBe('/v1/responses?api-version=2');
  });

  it('refuses a body with no model on any path', async () => {
    const response = await post('embeddings', { input: 'hi' });
    expect(response.status).toBe(HttpStatus.BadRequest);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_request', param: 'model' } });
    expect(provider.calls).toEqual([]);
  });

  it.each([
    ['a dot-dot segment', '/v1/../models'],
    ['dot-dot segments past the base path', '/v1/a/../../secret'],
    ['an encoded dot-dot segment', '/v1/%2e%2e/secret'],
    ['a dot segment', '/v1/./embeddings'],
  ])('refuses %s, and calls no provider', async (_case, rawPath) => {
    expect(await postRaw(rawPath)).toBe(HttpStatus.BadRequest);
    expect(provider.calls).toEqual([]);
  });

  it('keeps an encoded slash inside its segment', async () => {
    const response = await post('a%2F..%2F..%2Fsecret', { model: 'ollama/qwen3:32b' });
    expect(response.status).toBe(HttpStatus.Ok);
    expect(provider.calls[0]?.path).toBe('/v1/a%2F..%2F..%2Fsecret');
  });

  it('answers one model in OpenAI shape', async () => {
    const response = await fetch(`${base}/v1/models/ollama/qwen3:32b`);
    expect(response.status).toBe(HttpStatus.Ok);
    expect(await response.json()).toEqual({ id: 'ollama/qwen3:32b', object: 'model', created: 0, owned_by: 'ollama' });
  });

  it.each([
    ['a model the provider does not list', 'ollama/nope'],
    ['an unknown provider', 'lab/qwen3:32b'],
    ['a bare name', 'qwen3:32b'],
  ])('answers model_not_found for %s on GET /v1/models/<id>', async (_case, id) => {
    const response = await fetch(`${base}/v1/models/${id}`);
    expect(response.status).toBe(HttpStatus.NotFound);
    expect(await response.json()).toMatchObject({ error: { code: 'model_not_found' } });
  });

  describe('a provider turned off', () => {
    beforeEach(() => db.update(providers).set({ enabled: false }));

    it('is left out of GET /v1/models, and is not asked', async () => {
      const response = await fetch(`${base}/v1/models`);
      expect(await response.json()).toEqual({ object: 'list', data: [] });
      expect(provider.headers).toEqual([]);
    });

    it('answers model_not_found for its models, and calls it for nothing', async () => {
      const response = await chat({ model: 'ollama/qwen3:32b', messages: [] });
      expect(response.status).toBe(HttpStatus.NotFound);
      expect(await response.json()).toMatchObject({ error: { code: 'model_not_found', param: 'model' } });
      const one = await fetch(`${base}/v1/models/ollama/qwen3:32b`);
      expect(one.status).toBe(HttpStatus.NotFound);
      const props = await fetch(`${base}/v1/props?model=ollama/qwen3:32b`);
      expect(props.status).toBe(HttpStatus.NotFound);
      expect(provider.headers).toEqual([]);
    });
  });

  describe("a provider's own headers", () => {
    beforeEach(() =>
      db.update(providers).set({ headersSealed: { 'x-team': box.seal('lab'), 'openai-project': box.seal('p1') } }),
    );

    it('are sent with the key on every forward, model list and /props', async () => {
      await db.insert(providers).values({
        name: 'llama',
        baseUrl: llama.baseUrl,
        apiKeySealed: box.seal(FAKE_PROVIDER_KEY),
        headersSealed: { 'x-team': box.seal('lab'), 'openai-project': box.seal('p1') },
      });
      await chat({ model: 'ollama/qwen3:32b', messages: [] });
      await fetch(`${base}/v1/models`);
      await fetch(`${base}/v1/props?model=llama/qwen3:32b`);
      expect(provider.headers).toHaveLength(2);
      // The llama.cpp provider's list, the /props it is asked for its running model, then GET /v1/props.
      expect(llama.headers).toHaveLength(3);
      for (const sent of [...provider.headers, ...llama.headers]) {
        expect(sent).toMatchObject({
          authorization: `Bearer ${FAKE_PROVIDER_KEY}`,
          'x-team': 'lab',
          'openai-project': 'p1',
        });
      }
    });

    it('replace the key when one is named authorization', async () => {
      await db.update(providers).set({ headersSealed: { authorization: box.seal('Bearer other') } });
      const response = await chat({ model: 'ollama/qwen3:32b', messages: [] });
      expect(response.status).toBe(HttpStatus.Unauthorized);
      expect(provider.headers[0]?.authorization).toBe('Bearer other');
    });
  });

  it('asks a provider for its models once a minute, not on every list', async () => {
    await fetch(`${base}/v1/models`);
    await fetch(`${base}/v1/models`);
    await fetch(`${base}/v1/models/ollama/qwen3:32b`);
    expect(provider.gets).toEqual(['/v1/models']);
  });

  it("lists a llama.cpp provider's running models with the window it serves them in", async () => {
    await db
      .insert(providers)
      .values({ name: 'llama', baseUrl: llama.baseUrl, apiKeySealed: box.seal(FAKE_PROVIDER_KEY) });
    const response = await fetch(`${base}/v1/models`);
    const { data } = (await response.json()) as { data: Array<{ id: string; context_length?: number }> };
    const llamaModels = data.filter(({ id }) => id.startsWith('llama/'));
    expect(llamaModels).toEqual([
      expect.objectContaining({ id: `llama/${FAKE_LOADED_MODEL}`, context_length: FAKE_SERVED_WINDOW }),
      expect.not.objectContaining({ context_length: expect.anything() }),
    ]);
    expect(data.find(({ id }) => id === 'ollama/qwen3:32b')).not.toHaveProperty('context_length');
    expect(llama.gets).toEqual(['/v1/models', `/props?model=${encodeURIComponent(FAKE_LOADED_MODEL)}`]);
  });

  it("answers GET /v1/props with the provider's own /props, at the root beside its /v1", async () => {
    await db
      .insert(providers)
      .values({ name: 'llama', baseUrl: `${llama.baseUrl}/`, apiKeySealed: box.seal(FAKE_PROVIDER_KEY) });
    const response = await fetch(`${base}/v1/props?model=${encodeURIComponent('llama/qwen3:32b')}`);
    expect(response.status).toBe(HttpStatus.Ok);
    expect(await response.json()).toEqual({
      model_path: '/models/qwen3:32b.gguf',
      default_generation_settings: { n_ctx: FAKE_SERVED_WINDOW },
    });
    expect(llama.gets).toEqual([`/props?model=${encodeURIComponent('qwen3:32b')}`]);
  });

  it("relays a provider's own refusal of /props", async () => {
    const response = await fetch(`${base}/v1/props?model=ollama/qwen3:32b`);
    expect(response.status).toBe(HttpStatus.NotFound);
  });

  it.each([
    ['an unknown provider', '?model=lab/qwen3:32b', HttpStatus.NotFound, 'model_not_found'],
    ['no model', '', HttpStatus.BadRequest, 'invalid_request'],
  ])('refuses GET /v1/props for %s', async (_case, query, status, code) => {
    const response = await fetch(`${base}/v1/props${query}`);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code, param: 'model' } });
  });

  it('answers 404 in OpenAI words for a path it does not serve', async () => {
    const response = await fetch(`${base}/v1/embeddings`);
    expect(response.status).toBe(HttpStatus.NotFound);
    expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
  });
});
