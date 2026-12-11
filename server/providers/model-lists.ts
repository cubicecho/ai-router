import { MS_PER_SECOND } from '../consts.ts';
import type { Provider } from '../db/tables/providers.ts';
import { MODEL_LIST_DEFAULTS, type ModelListSettings } from '../defaults.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { askForModels, type ModelList } from './ask-models.ts';

/** How a list is read. */
export interface ReadModelListOptions {
  /** Ask the provider now, and keep its answer in place of the one kept. */
  refresh?: boolean;
}

/**
 * Every provider's model list, kept in memory for a while: what `/v1/models` and `providerModels` read. A provider's
 * list is dropped when its row is written or deleted.
 */
export interface ModelLists {
  /**
   * A provider's list: the one kept, or asked for now when there is none, it is older than `cacheSeconds`, or
   * `refresh` is set. A failure is kept too, so a provider that is down costs one wait per `cacheSeconds`.
   *
   * @param provider - The provider.
   * @param options - Whether to ask it now.
   * @returns Its list. Never rejects.
   */
  read: (provider: Provider, options?: ReadModelListOptions) => Promise<ModelList>;
  /**
   * Drops a provider's list, so the next read asks it.
   *
   * @param providerId - The provider's id.
   */
  forget: (providerId: string) => void;
}

/** A list kept: the answer, asked for or on its way, and when it goes stale. */
interface KeptList {
  answer: Promise<ModelList>;
  staleAtMs: number;
}

/**
 * Makes the model lists, empty.
 *
 * @param box - Opens each provider's key, for its own call only.
 * @param overrides - The timeout and how long a list is kept, for a test.
 * @param nowMs - The clock.
 * @returns The lists.
 */
export function createModelLists(
  box: SecretBox,
  overrides: Partial<ModelListSettings> = {},
  nowMs: () => number = Date.now,
): ModelLists {
  const { timeoutSeconds, cacheSeconds } = { ...MODEL_LIST_DEFAULTS, ...overrides };
  const kept = new Map<string, KeptList>();
  return {
    read: (provider, { refresh = false } = {}) => {
      const now = nowMs();
      const known = kept.get(provider.id);
      const isFresh = known !== undefined && !refresh && now < known.staleAtMs;
      if (isFresh) {
        return known.answer;
      }
      // Kept while it is on its way, so reads at the same time ask the provider once.
      const answer = askForModels(provider, box, timeoutSeconds);
      kept.set(provider.id, { answer, staleAtMs: now + cacheSeconds * MS_PER_SECOND });
      return answer;
    },
    forget: (providerId) => {
      kept.delete(providerId);
    },
  };
}
