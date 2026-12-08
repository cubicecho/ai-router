import { errorMessage } from '@cubicecho/server-kit/graphql';
import { z } from 'zod';
import { MS_PER_SECOND } from '../consts.ts';
import type { Provider } from '../db/tables/providers.ts';
import { PROVIDER_CALL_DEFAULTS, type ProviderCallSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { providerHeaders, providerUrl } from './reach.ts';

/** What a provider said when asked for its models. */
export interface ProviderTest {
  /** Whether it answered with a model list. */
  ok: boolean;
  /** The models it lists, by its own names, such as `qwen3:32b`. Empty when it failed. */
  models: string[];
  /** Why it failed; null when it answered. */
  error: string | null;
}

/** OpenAI's model list, the part read here. */
const modelListSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

/**
 * Asks a provider for its models, `GET <baseUrl>/models`, with its key.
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
  try {
    const answer = await fetch(providerUrl(provider, 'models'), {
      headers: providerHeaders(provider, box),
      signal: AbortSignal.timeout(testTimeoutSeconds * MS_PER_SECOND),
    });
    if (!answer.ok) {
      return failed(`The provider answered ${answer.status} ${answer.statusText}.`);
    }
    const parsed = modelListSchema.safeParse(await answer.json());
    if (!parsed.success) {
      return failed('The provider answered, but not with an OpenAI model list.');
    }
    return { ok: true, models: parsed.data.data.map((model) => model.id), error: null };
  } catch (error) {
    const isTimeout = error instanceof DOMException && error.name === 'TimeoutError';
    return failed(isTimeout ? `No answer within ${testTimeoutSeconds} s.` : errorMessage(error));
  }
}

/**
 * A failed test.
 *
 * @param error - Why it failed.
 * @returns The test, with no models.
 */
function failed(error: string): ProviderTest {
  return { ok: false, models: [], error };
}
