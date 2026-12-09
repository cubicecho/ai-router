import { createServer, type Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express from 'express';
import { providers } from '../../server/db/tables/providers.ts';
import { createModelsDoor, MODELS_PATH } from '../../server/models/door.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../helpers.ts';
import {
  FAKE_PROVIDER_KEY,
  FAKE_PROVIDER_MODELS,
  FAKE_STREAM_CHUNKS,
  type FakeProvider,
  startFakeProvider,
} from './fake-provider.ts';

/** How long the door waits for a provider's model list in these tests, so a silent one is left out quickly. */
const LIST_TIMEOUT_SECONDS = 0.2;

describe('the models door, /v1', () => {
  const box = createTestBox();
  let db: TestDb;
  let provider: FakeProvider;
  let silent: Server;
  let silentUrl: string;
  let server: Server;
  let base: string;

  /**
   * Posts a chat call to the door.
   *
   * @param body - The body.
   * @returns The response.
   */
  const chat = (body: unknown): Promise<Response> =>
    fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    db = await createTestDb();
    provider = await startFakeProvider();
    // A provider that takes every call and never answers.
    silent = createServer(() => undefined).listen(0, '127.0.0.1');
    await new Promise((resolve) => silent.once('listening', resolve));
    silentUrl = `http://127.0.0.1:${portOf(silent)}/v1`;
    const app = express().use(MODELS_PATH, createModelsDoor({ db, box }, { listTimeoutSeconds: LIST_TIMEOUT_SECONDS }));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    silent.closeAllConnections();
    await new Promise((resolve) => silent.close(resolve));
    await provider.close();
    await closeTestDb(db);
  });
  beforeEach(async () => {
    await resetTestDb(db);
    provider.calls.length = 0;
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
        authorization: `Bearer ${FAKE_PROVIDER_KEY}`,
        body: { model: 'qwen3:32b', messages: [{ role: 'user', content: 'hi' }] },
      },
    ]);
  });

  it('passes a stream through untouched, its chunks in order and the usage chunk with them', async () => {
    const response = await chat({ model: 'ollama/qwen3:32b', stream: true, messages: [] });
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('x-ratelimit-remaining-tokens')).toBe('42');
    const events = FAKE_STREAM_CHUNKS.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`);
    expect(await response.text()).toBe(`${events.join('')}data: [DONE]\n\n`);
    expect(provider.calls[0]?.body).toEqual({ model: 'qwen3:32b', stream: true, messages: [] });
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

  it('answers 404 in OpenAI words for a path it does not serve', async () => {
    const response = await fetch(`${base}/v1/embeddings`, { method: 'POST' });
    expect(response.status).toBe(HttpStatus.NotFound);
    expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
  });
});
