import type { Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express from 'express';
import { providers } from '../../server/db/tables/providers.ts';
import { spaceModels } from '../../server/db/tables/space-models.ts';
import { spaces } from '../../server/db/tables/spaces.ts';
import { createModelsDoor, type RunnerChat } from '../../server/models/door.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../helpers.ts';
import { FAKE_PROVIDER_KEY, FAKE_STREAM_CHUNKS, type FakeProvider, startFakeProvider } from './fake-provider.ts';

/** A runner's answer, as the tasks would build it. */
const RUNNER_ANSWER = { object: 'chat.completion', choices: [{ index: 0, message: { content: 'done' } }] };

/** What the fake runners were asked. */
interface RunnerCall {
  spaceSlug: string;
  model: string;
  taskId: string | null;
}

/**
 * Runners that answer for `agent` only, and remember what they were asked.
 *
 * @param calls - Where each call is kept.
 * @returns The hook.
 */
function fakeRunnerChat(calls: RunnerCall[]): RunnerChat {
  return {
    listRunnerModels: async () => [{ id: 'agent' }],
    complete: async ({ spaceSlug, model, taskId }) => {
      calls.push({ spaceSlug, model, taskId });
      return model === 'agent' ? Response.json(RUNNER_ANSWER) : undefined;
    },
  };
}

describe('the models door, /s/<space>/v1', () => {
  const box = createTestBox();
  const runnerCalls: RunnerCall[] = [];
  let db: TestDb;
  let provider: FakeProvider;
  let server: Server;
  let base: string;

  /**
   * Posts a chat call to a space's door.
   *
   * @param body - The body.
   * @param headers - Extra headers.
   * @param space - The space's slug.
   * @returns The response.
   */
  const chat = (body: unknown, headers: Record<string, string> = {}, space = 'lab'): Promise<Response> =>
    fetch(`${base}/s/${space}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    db = await createTestDb();
    provider = await startFakeProvider();
    const app = express().use('/s/:space/v1', createModelsDoor({ db, box, runnerChat: fakeRunnerChat(runnerCalls) }));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await provider.close();
    await closeTestDb(db);
  });
  beforeEach(async () => {
    await resetTestDb(db);
    provider.calls.length = 0;
    runnerCalls.length = 0;
    const [space] = await db.insert(spaces).values({ slug: 'lab', name: 'Lab' }).returning();
    const [ollama] = await db
      .insert(providers)
      .values({ name: 'ollama', baseUrl: `${provider.baseUrl}/`, apiKeySealed: box.seal(FAKE_PROVIDER_KEY) })
      .returning();
    if (space === undefined || ollama === undefined) {
      throw new Error('The seed rows were not written.');
    }
    await db.insert(spaceModels).values({ spaceId: space.id, providerId: ollama.id, model: 'qwen3:32b' });
  });

  it("lists the space's provider models and its runners", async () => {
    const response = await fetch(`${base}/s/lab/v1/models`);
    expect(response.status).toBe(HttpStatus.Ok);
    expect(await response.json()).toEqual({
      object: 'list',
      data: [
        { id: 'ollama/qwen3:32b', object: 'model', created: 0, owned_by: 'ollama' },
        { id: 'agent', object: 'model', created: 0, owned_by: 'ai-router' },
      ],
    });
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

  it('refuses a provider model the space does not offer', async () => {
    const response = await chat({ model: 'ollama/llama3:8b', messages: [] });
    expect(response.status).toBe(HttpStatus.Forbidden);
    expect(await response.json()).toMatchObject({
      error: { type: 'permission_error', code: 'model_not_offered', param: 'model' },
    });
    expect(provider.calls).toEqual([]);
  });

  it('answers 404 in OpenAI words for a space that does not exist', async () => {
    const response = await chat({ model: 'ollama/qwen3:32b', messages: [] }, {}, 'nowhere');
    expect(response.status).toBe(HttpStatus.NotFound);
    expect(await response.json()).toMatchObject({
      error: { code: 'not_found', message: 'There is no space "nowhere".' },
    });
  });

  it('asks the runners for a name that is no provider model, with the task id', async () => {
    const response = await chat({ model: 'agent', messages: [] }, { 'x-task-id': 'task-1' });
    expect(response.status).toBe(HttpStatus.Ok);
    expect(await response.json()).toEqual(RUNNER_ANSWER);
    expect(runnerCalls).toEqual([{ spaceSlug: 'lab', model: 'agent', taskId: 'task-1' }]);
  });

  it('answers model_not_found when no runner has the name', async () => {
    const response = await chat({ model: 'nobody', messages: [] });
    expect(response.status).toBe(HttpStatus.NotFound);
    expect(await response.json()).toMatchObject({ error: { code: 'model_not_found' } });
    expect(runnerCalls).toEqual([{ spaceSlug: 'lab', model: 'nobody', taskId: null }]);
  });

  it('refuses a body with no model', async () => {
    const response = await chat({ messages: [] });
    expect(response.status).toBe(HttpStatus.BadRequest);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_request', param: 'model' } });
  });
});
