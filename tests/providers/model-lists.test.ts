import { createServer, type Server } from 'node:http';
import { MS_PER_SECOND } from '../../server/consts.ts';
import type { Provider } from '../../server/db/tables/providers.ts';
import { MODEL_LIST_DEFAULTS } from '../../server/defaults.ts';
import { createModelLists } from '../../server/providers/model-lists.ts';
import { ModelListSkip } from '../../server/providers/vocabulary.ts';
import { createTestBox, portOf } from '../helpers.ts';
import {
  FAKE_PROVIDER_KEY,
  FAKE_PROVIDER_MODELS,
  type FakeProvider,
  startFakeProvider,
} from '../models/fake-provider.ts';

/** How long a list may take in these tests, so a silent provider is skipped quickly. */
const SHORT_TIMEOUT_SECONDS = 0.2;

describe('the model lists', () => {
  const box = createTestBox();
  let provider: FakeProvider;
  let silent: Server;
  let nowMs = 0;
  const clock = () => nowMs;

  /**
   * A provider row, never stored: the lists read only its id, URL and key.
   *
   * @param baseUrl - Where it is.
   * @param apiKey - Its key.
   * @returns The row.
   */
  const providerAt = (baseUrl: string, apiKey = FAKE_PROVIDER_KEY): Provider => ({
    id: crypto.randomUUID(),
    name: 'fake',
    baseUrl,
    apiKeySealed: box.seal(apiKey),
    headersSealed: {},
    enabled: true,
    hasApiKey: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });

  beforeAll(async () => {
    provider = await startFakeProvider();
    silent = createServer(() => undefined).listen(0, '127.0.0.1');
    await new Promise((resolve) => silent.once('listening', resolve));
  });
  afterAll(async () => {
    silent.closeAllConnections();
    await new Promise((resolve) => silent.close(resolve));
    await provider.close();
  });
  beforeEach(() => {
    provider.gets.length = 0;
    nowMs = 0;
  });

  it('keeps a list for cacheSeconds, then asks again', async () => {
    const lists = createModelLists(box, {}, clock);
    const row = providerAt(provider.baseUrl);
    const first = await lists.read(row);
    expect(first).toEqual({ models: FAKE_PROVIDER_MODELS.map((id) => ({ id, contextLength: null })), skipped: null });
    await lists.read(row);
    expect(provider.gets).toHaveLength(1);
    nowMs = MODEL_LIST_DEFAULTS.cacheSeconds * MS_PER_SECOND;
    await lists.read(row);
    expect(provider.gets).toHaveLength(2);
  });

  it('asks once for reads made at the same time', async () => {
    const lists = createModelLists(box, {}, clock);
    const row = providerAt(provider.baseUrl);
    await Promise.all([lists.read(row), lists.read(row), lists.read(row)]);
    expect(provider.gets).toHaveLength(1);
  });

  it('asks again on refresh, and after a provider is forgotten', async () => {
    const lists = createModelLists(box, {}, clock);
    const row = providerAt(provider.baseUrl);
    await lists.read(row);
    await lists.read(row, { refresh: true });
    lists.forget(row.id);
    await lists.read(row);
    expect(provider.gets).toHaveLength(3);
  });

  it('keeps a failure too', async () => {
    const lists = createModelLists(box, {}, clock);
    const row = providerAt(provider.baseUrl, 'sk-wrong');
    await lists.read(row);
    await lists.read(row);
    expect(provider.gets).toHaveLength(1);
  });

  it.each([
    ['a refused key', () => providerAt(provider.baseUrl, 'sk-wrong'), ModelListSkip.RefusedKey],
    ['an error answer', () => providerAt(`${provider.baseUrl}/nowhere`), ModelListSkip.BadAnswer],
    ['no provider at the address', () => providerAt('http://127.0.0.1:1/v1'), ModelListSkip.Unreachable],
    ['a silent provider', () => providerAt(`http://127.0.0.1:${portOf(silent)}/v1`), ModelListSkip.Timeout],
  ])('says why it skipped %s', async (_case, row, reason) => {
    const lists = createModelLists(box, { timeoutSeconds: SHORT_TIMEOUT_SECONDS }, clock);
    const { models, skipped } = await lists.read(row());
    expect(models).toEqual([]);
    expect(skipped).toEqual({ reason, message: expect.any(String) });
  });
});
