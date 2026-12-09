// What a workspace's runners can be picked from: the harnesses and models its workers offer. Pure, so it is tested
// without a browser.

/** The harnesses a runner can run on, in the order the page shows them. */
export const HARNESSES = ['claude', 'agent-core'] as const;
export type HarnessValue = (typeof HARNESSES)[number];

/** What `claude` runs when a worker offers it with no list of its own: Claude Code's `--model` names. */
export const CLAUDE_MODELS = ['sonnet', 'opus', 'haiku'] as const;

/** A harness and a model: one runner. */
export interface RunnerPick {
  harness: HarnessValue;
  model: string;
}

/** A harness a worker offers, with its models. An empty list is any model. */
export interface OfferedHarness {
  name: HarnessValue;
  models: string[];
}

/** A worker as the settings page reads it. */
export interface WorkerChoice {
  id: string;
  /** `workers.harnesses`, as the worker reported it. */
  harnesses: unknown;
}

/** What the workers in scope run on one harness. */
export interface HarnessScope {
  /** Whether any of them offers it. */
  isOffered: boolean;
  /** The models they name, or null when one of them runs any model. */
  models: ReadonlySet<string> | null;
}

/** What separates the harness from the model in a pick's key. A model never holds a line break. */
const KEY_SEPARATOR = '\n';

/**
 * A pick as one string, for sets and form values.
 *
 * @param pick - The harness and model.
 * @returns Its key.
 */
export function pickKey({ harness, model }: RunnerPick): string {
  return `${harness}${KEY_SEPARATOR}${model}`;
}

/**
 * Whether a word is a harness this page knows.
 *
 * @param word - The word.
 * @returns Whether it is one.
 */
export function isHarness(word: unknown): word is HarnessValue {
  return HARNESSES.some((harness) => harness === word);
}

/**
 * Reads a pick's key back.
 *
 * @param key - The key.
 * @returns The pick, or null for a key no pick makes.
 */
export function pickOf(key: string): RunnerPick | null {
  const at = key.indexOf(KEY_SEPARATOR);
  const harness = key.slice(0, at);
  return at < 0 || !isHarness(harness) ? null : { harness, model: key.slice(at + 1) };
}

/**
 * A workspace model as `/v1` and an `agent-core` runner name it.
 *
 * @param providerName - The provider's name.
 * @param model - The provider's own name for the model.
 * @returns `<provider>/<model>`.
 */
export function workspaceModelName(providerName: string, model: string): string {
  return `${providerName}/${model}`;
}

/**
 * The provider an `agent-core` model names: what comes before its first slash.
 *
 * @param model - `<provider>/<model>`.
 * @returns The provider's name, or null when it names none.
 */
export function providerNameOf(model: string): string | null {
  const slash = model.indexOf('/');
  return slash <= 0 ? null : model.slice(0, slash);
}

/**
 * Reads what a worker says it offers, skipping anything malformed.
 *
 * @param harnesses - `workers.harnesses`.
 * @returns Its harnesses.
 */
export function offeredHarnesses(harnesses: unknown): OfferedHarness[] {
  if (!Array.isArray(harnesses)) {
    return [];
  }
  return harnesses.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null || !('name' in entry) || !isHarness(entry.name)) {
      return [];
    }
    const models = 'models' in entry && Array.isArray(entry.models) ? entry.models : [];
    return [{ name: entry.name, models: models.filter((model): model is string => typeof model === 'string') }];
  });
}

/**
 * The workers whose offers the page picks from: the ones listed for the workspace, or every worker while none is.
 *
 * @param workers - Every worker.
 * @param listedIds - The workspace's listed workers.
 * @returns The workers in scope.
 */
export function workersInScope<T extends WorkerChoice>(workers: readonly T[], listedIds: ReadonlySet<string>): T[] {
  return listedIds.size === 0 ? [...workers] : workers.filter((worker) => listedIds.has(worker.id));
}

/**
 * What the workers run on one harness, together.
 *
 * @param workers - The workers in scope.
 * @param harness - The harness.
 * @returns Whether any offers it, and the union of their models (null when one runs any).
 */
export function harnessScope(workers: readonly WorkerChoice[], harness: HarnessValue): HarnessScope {
  const offers = workers.flatMap((worker) => offeredHarnesses(worker.harnesses).filter(({ name }) => name === harness));
  if (offers.some(({ models }) => models.length === 0)) {
    return { isOffered: true, models: null };
  }
  return { isOffered: offers.length > 0, models: new Set(offers.flatMap(({ models }) => models)) };
}

/**
 * The models the `claude` harness can be picked with: those the workers name, or Claude Code's own when one runs any.
 *
 * @param scope - What the workers run on `claude`.
 * @returns The models, sorted, the defaults first.
 */
export function claudeModelsOf(scope: HarnessScope): string[] {
  if (scope.models === null) {
    return [...CLAUDE_MODELS];
  }
  const named = [...scope.models];
  const known = CLAUDE_MODELS.filter((model) => named.includes(model));
  return [...known, ...named.filter((model) => !known.some((name) => name === model)).sort()];
}
