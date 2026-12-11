import type { Provider } from '../db/tables/providers.ts';
import { PROVIDER_CALL_DEFAULTS, type ProviderCallSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { askForModels } from './ask-models.ts';

/** What a provider said when asked for its models. */
export interface ProviderTest {
  /** Whether it answered with a model list. */
  ok: boolean;
  /** The models it lists, by its own names, such as `qwen3:32b`. Empty when it failed. */
  models: string[];
  /** Why it failed; null when it answered. */
  error: string | null;
}

/**
 * Asks a provider for its models now, `GET <baseUrl>/models`, with its key. The model lists' cache is not read.
 *
 * @param provider - The provider.
 * @param box - Opens its sealed key.
 * @param overrides - The call's timeout, for a test.
 * @returns What it said. A failure is told in `error`, never thrown.
 */
export async function testProvider(
  provider: Provider,
  box: SecretBox,
  overrides: Partial<ProviderCallSettings> = {},
): Promise<ProviderTest> {
  const { testTimeoutSeconds } = { ...PROVIDER_CALL_DEFAULTS, ...overrides };
  const { models, skipped } = await askForModels(provider, box, testTimeoutSeconds);
  return { ok: skipped === null, models: models.map(({ id }) => id), error: skipped?.message ?? null };
}
