import type { Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import express from 'express';
import { providers } from '../../server/db/tables/providers.ts';
import { usage } from '../../server/db/tables/usage.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { createModelsDoor, MODELS_PATH } from '../../server/models/door.ts';
import { createPoolBalancer } from '../../server/pools/balancer.ts';
import { createModelLists } from '../../server/providers/model-lists.ts';
import { createUsageLog, type UsageLog } from '../../server/usage/log.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, resetTestDb, type TestDb } from '../helpers.ts';
import {
  FAKE_CHAT_USAGE,
  FAKE_PROVIDER_KEY,
  FAKE_RESPONSES_USAGE,
  FAKE_STREAM_OPTIONS_REFUSAL,
  FAKE_USAGE_CHUNK,
  type FakeProvider,
  startFakeProvider,
} from './fake-provider.ts';

/** The counts of one row of the usage table, as a test compares them. */
interface Counted {
  model: string;
  workspaceId: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

describe('usage counts on /v1', () => {
  const box = createTestBox();
  let db: TestDb;
  let provider: FakeProvider;
  let refusing: FakeProvider;
  let server: Server;
  let base: string;
  let log: UsageLog;

  /**
   * Posts a call to the door.
   *
   * @param path - The path after the origin, such as `/v1/chat/completions`.
   * @param body - The body.
   * @returns The response.
   */
  const post = (path: string, body: unknown): Promise<Response> =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  /**
   * Reads every count once the log has written.
   *
   * @returns The rows, by model.
   */
  const counted = async (): Promise<Counted[]> => {
    await log.settle();
    const rows = await db.select().from(usage);
    return rows
      .map(({ model, workspaceId, requests, inputTokens, outputTokens }) => ({
        model,
        workspaceId,
        requests,
        inputTokens,
        outputTokens,
      }))
      .sort((left, right) => left.model.localeCompare(right.model));
  };

  beforeAll(async () => {
    db = await createTestDb();
    provider = await startFakeProvider();
    refusing = await startFakeProvider({ refuseStreamOptions: true });
    log = createUsageLog(db);
    const modelLists = createModelLists(box);
    const app = express().use(
      MODELS_PATH,
      createModelsDoor({ db, box, modelLists, usage: log, pools: createPoolBalancer() }),
    );
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${portOf(server)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await provider.close();
    await refusing.close();
    await closeTestDb(db);
  });
  beforeEach(async () => {
    await log.settle();
    await resetTestDb(db);
    provider.calls.length = 0;
    refusing.calls.length = 0;
    const apiKeySealed = box.seal(FAKE_PROVIDER_KEY);
    await db.insert(providers).values([
      { name: 'ollama', baseUrl: provider.baseUrl, apiKeySealed },
      { name: 'old', baseUrl: refusing.baseUrl, apiKeySealed },
    ]);
  });

  it('counts a chat completion with the tokens its answer reports, under no workspace', async () => {
    const response = await post('/v1/chat/completions', { model: 'ollama/qwen3:32b', messages: [] });
    expect(await response.json()).toMatchObject({ usage: FAKE_CHAT_USAGE });
    expect(await counted()).toEqual([
      { model: 'qwen3:32b', workspaceId: null, requests: 1, inputTokens: 11, outputTokens: 7 },
    ]);
  });

  it('adds up the calls of a day in one row', async () => {
    await post('/v1/chat/completions', { model: 'ollama/qwen3:32b', messages: [] });
    await post('/v1/chat/completions', { model: 'ollama/qwen3:32b', messages: [] });
    await post('/v1/chat/completions', { model: 'ollama/llama3:8b', messages: [] });
    expect(await counted()).toEqual([
      { model: 'llama3:8b', workspaceId: null, requests: 1, inputTokens: 11, outputTokens: 7 },
      { model: 'qwen3:32b', workspaceId: null, requests: 2, inputTokens: 22, outputTokens: 14 },
    ]);
  });

  it('asks a stream for its usage, passes the usage chunk on, and counts it', async () => {
    const response = await post('/v1/chat/completions', { model: 'ollama/qwen3:32b', stream: true, messages: [] });
    expect(await response.text()).toContain(JSON.stringify(FAKE_USAGE_CHUNK));
    expect(provider.calls[0]?.body.stream_options).toEqual({ include_usage: true });
    expect(await counted()).toEqual([
      { model: 'qwen3:32b', workspaceId: null, requests: 1, inputTokens: 3, outputTokens: 2 },
    ]);
  });

  it("leaves a caller's own include_usage as it is, and counts the call with no tokens when it says no", async () => {
    const body = { model: 'ollama/qwen3:32b', stream: true, stream_options: { include_usage: false }, messages: [] };
    const response = await post('/v1/chat/completions', body);
    expect(await response.text()).not.toContain('"usage"');
    expect(provider.calls[0]?.body.stream_options).toEqual({ include_usage: false });
    expect(await counted()).toEqual([
      { model: 'qwen3:32b', workspaceId: null, requests: 1, inputTokens: 0, outputTokens: 0 },
    ]);
  });

  it.each([
    ['plain', false],
    ['streamed', true],
  ])('counts a %s response of the Responses API', async (_case, stream) => {
    const response = await post('/v1/responses', { model: 'ollama/qwen3:32b', input: 'count me', stream });
    expect(response.status).toBe(HttpStatus.Ok);
    await response.text();
    expect(provider.calls[0]?.body).not.toHaveProperty('stream_options');
    const { input_tokens: inputTokens, output_tokens: outputTokens } = FAKE_RESPONSES_USAGE;
    expect(await counted()).toEqual([
      { model: 'qwen3:32b', workspaceId: null, requests: 1, inputTokens, outputTokens },
    ]);
  });

  it('counts a call whose answer reports no usage as a call with no tokens', async () => {
    await post('/v1/embeddings', { model: 'ollama/nomic-embed-text', input: 'hi' });
    expect(await counted()).toEqual([
      { model: 'nomic-embed-text', workspaceId: null, requests: 1, inputTokens: 0, outputTokens: 0 },
    ]);
  });

  it("counts nothing for a provider's refusal, and relays it as it came", async () => {
    await db.update(providers).set({ apiKeySealed: box.seal('wrong') });
    const response = await post('/v1/chat/completions', { model: 'ollama/qwen3:32b', stream: true, messages: [] });
    expect(response.status).toBe(HttpStatus.Unauthorized);
    expect(await response.json()).toEqual({ error: { message: 'bad key' } });
    expect(provider.calls).toHaveLength(0);
    expect(await counted()).toEqual([]);
  });

  it('sends a stream again without include_usage when the provider refuses it, and stops adding it', async () => {
    const first = await post('/v1/chat/completions', { model: 'old/qwen3:32b', stream: true, messages: [] });
    expect(first.status).toBe(HttpStatus.Ok);
    expect(await first.text()).not.toContain(FAKE_STREAM_OPTIONS_REFUSAL);
    expect(refusing.calls.map(({ body }) => body.stream_options)).toEqual([{ include_usage: true }, undefined]);

    const second = await post('/v1/chat/completions', { model: 'old/qwen3:32b', stream: true, messages: [] });
    expect(second.status).toBe(HttpStatus.Ok);
    await second.text();
    expect(refusing.calls).toHaveLength(3);
    expect(refusing.calls[2]?.body).not.toHaveProperty('stream_options');
    expect(await counted()).toEqual([
      { model: 'qwen3:32b', workspaceId: null, requests: 2, inputTokens: 0, outputTokens: 0 },
    ]);
  });

  it("relays a caller's own stream_options refused, without sending it again", async () => {
    const body = { model: 'old/qwen3:32b', stream: true, stream_options: { include_usage: true }, messages: [] };
    const response = await post('/v1/chat/completions', body);
    expect(response.status).toBe(HttpStatus.BadRequest);
    expect(await response.text()).toContain(FAKE_STREAM_OPTIONS_REFUSAL);
    expect(refusing.calls).toHaveLength(1);
    expect(await counted()).toEqual([]);
  });

  describe('under a workspace, /v1/w/<slug>', () => {
    let workspaceId: string;

    beforeEach(async () => {
      const [workspace] = await db.insert(workspaces).values({ slug: 'work', name: 'Work' }).returning();
      workspaceId = workspace?.id ?? '';
    });

    it('forwards as /v1 does and counts the calls to the workspace, apart from calls on /v1', async () => {
      const response = await post('/v1/w/work/chat/completions', { model: 'ollama/qwen3:32b', messages: [] });
      expect(response.status).toBe(HttpStatus.Ok);
      expect(provider.calls[0]?.path).toBe('/v1/chat/completions');
      await post('/v1/chat/completions', { model: 'ollama/qwen3:32b', messages: [] });
      const rows = await counted();
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          { model: 'qwen3:32b', workspaceId, requests: 1, inputTokens: 11, outputTokens: 7 },
          { model: 'qwen3:32b', workspaceId: null, requests: 1, inputTokens: 11, outputTokens: 7 },
        ]),
      );
    });

    it('lists the models as /v1 does', async () => {
      const response = await fetch(`${base}/v1/w/work/models`);
      expect(response.status).toBe(HttpStatus.Ok);
      const { data } = (await response.json()) as { data: Array<{ id: string }> };
      expect(data.map(({ id }) => id)).toContain('ollama/qwen3:32b');
    });

    it('counts a call through a slug no workspace has under no workspace', async () => {
      const response = await post('/v1/w/gone/chat/completions', { model: 'ollama/qwen3:32b', messages: [] });
      expect(response.status).toBe(HttpStatus.Ok);
      expect(await counted()).toEqual([
        { model: 'qwen3:32b', workspaceId: null, requests: 1, inputTokens: 11, outputTokens: 7 },
      ]);
    });
  });
});
