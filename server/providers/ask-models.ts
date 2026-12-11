import { errorMessage } from '@cubicecho/server-kit/graphql';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { z } from 'zod';
import { MS_PER_SECOND } from '../consts.ts';
import type { Provider } from '../db/tables/providers.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import { providerHeaders, providerRootUrl, providerUrl } from './reach.ts';
import { ModelListSkip } from './vocabulary.ts';

// Asking a provider for its models (`GET <baseUrl>/models`), and a llama.cpp provider for the window it serves each
// running model in (`GET <root>/props?model=<id>`).

/** One model a provider lists. */
export interface ProviderModelEntry {
  /** The model as the provider names it, such as `qwen3:32b`. */
  id: string;
  /** The window it is served in, in tokens: what llama.cpp's `/props` says. Null when the provider doesn't say. */
  contextLength: number | null;
}

/** Why a provider's models were left out, and what it said. */
export interface ModelListSkipped {
  reason: ModelListSkip;
  /** What happened, for a person, such as `The provider answered 401 Unauthorized.` */
  message: string;
}

/** What a provider answered when asked for its models. */
export interface ModelList {
  /** Its models, in its order. Empty when it was skipped. */
  models: ProviderModelEntry[];
  /** Why it was skipped; null when it answered with a model list. */
  skipped: ModelListSkipped | null;
}

/** The `owned_by` llama.cpp's server puts on every model it lists. */
const LLAMA_CPP_OWNER = 'llamacpp';

/** The `status.value` a llama.cpp router gives a model that is running. */
const LLAMA_CPP_LOADED = 'loaded';

/** One entry of OpenAI's model list, with the parts llama.cpp adds. */
const modelEntrySchema = z.object({
  id: z.string(),
  owned_by: z.string().optional(),
  /** llama.cpp's: the model file's facts, `n_ctx_train` among them. */
  meta: z.record(z.string(), z.unknown()).nullish(),
  /** A llama.cpp router's: whether the model is loaded. */
  status: z.object({ value: z.string() }).partial().nullish(),
});
type ModelEntry = z.infer<typeof modelEntrySchema>;

/** OpenAI's model list, the part read here. */
const modelListSchema = z.object({ data: z.array(modelEntrySchema) });

/** llama.cpp's `/props`, the part read here. */
const propsSchema = z.object({ default_generation_settings: z.object({ n_ctx: z.number().int().positive() }) });

/** The answers that refuse the provider's key. */
const REFUSED_KEY_STATUSES: ReadonlySet<number> = new Set([HttpStatus.Unauthorized, HttpStatus.Forbidden]);

/**
 * Asks a provider for its models, `GET <baseUrl>/models`, with its key. For a llama.cpp provider, each running model's
 * served window is asked for too.
 *
 * @param provider - The provider.
 * @param box - Opens its sealed key.
 * @param timeoutSeconds - How long the list may take, and then each `/props`.
 * @returns What it said. A failure is told in `skipped`, never thrown.
 */
export async function askForModels(provider: Provider, box: SecretBox, timeoutSeconds: number): Promise<ModelList> {
  let entries: ModelEntry[];
  try {
    const answer = await fetch(providerUrl(provider, 'models'), {
      headers: providerHeaders(provider, box),
      signal: AbortSignal.timeout(timeoutSeconds * MS_PER_SECOND),
    });
    if (!answer.ok) {
      const reason = REFUSED_KEY_STATUSES.has(answer.status) ? ModelListSkip.RefusedKey : ModelListSkip.BadAnswer;
      return skipped(reason, `The provider answered ${answer.status} ${answer.statusText}.`);
    }
    const parsed = modelListSchema.safeParse(await answer.json().catch(() => undefined));
    if (!parsed.success) {
      return skipped(ModelListSkip.BadAnswer, 'The provider answered, but not with an OpenAI model list.');
    }
    entries = parsed.data.data;
  } catch (error) {
    const isTimeout = error instanceof DOMException && error.name === 'TimeoutError';
    if (isTimeout) {
      return skipped(ModelListSkip.Timeout, `Unreachable after ${timeoutSeconds}s`);
    }
    return skipped(ModelListSkip.Unreachable, errorMessage(error));
  }
  const models = isLlamaCppListing(entries)
    ? await Promise.all(entries.map((entry) => withServedWindow(provider, box, entry, timeoutSeconds)))
    : entries.map(({ id }) => ({ id, contextLength: null }));
  return { models, skipped: null };
}

/**
 * A list that was skipped.
 *
 * @param reason - Why.
 * @param message - What happened.
 * @returns The list, with no models.
 */
function skipped(reason: ModelListSkip, message: string): ModelList {
  return { models: [], skipped: { reason, message } };
}

/**
 * Tells whether a listing comes from llama.cpp's server.
 *
 * @param entries - The provider's listing.
 * @returns True when an entry is owned by `llamacpp` or carries llama.cpp's `meta.n_ctx_train`.
 */
function isLlamaCppListing(entries: readonly ModelEntry[]): boolean {
  return entries.some((entry) => entry.owned_by === LLAMA_CPP_OWNER || entry.meta?.n_ctx_train !== undefined);
}

/**
 * One llama.cpp model, with the window it is served in when it is running.
 *
 * @param provider - The provider.
 * @param box - Opens its key.
 * @param entry - The model as listed.
 * @param timeoutSeconds - How long `/props` may take.
 * @returns The model. A router's model that is not loaded isn't asked about, since asking could start it.
 */
async function withServedWindow(
  provider: Provider,
  box: SecretBox,
  entry: ModelEntry,
  timeoutSeconds: number,
): Promise<ProviderModelEntry> {
  const isStopped = entry.status != null && entry.status.value !== LLAMA_CPP_LOADED;
  if (isStopped) {
    return { id: entry.id, contextLength: null };
  }
  return { id: entry.id, contextLength: await readServedWindow(provider, box, entry.id, timeoutSeconds) };
}

/**
 * Asks a llama.cpp provider which window it serves a model in: `default_generation_settings.n_ctx` of its `/props`.
 *
 * @param provider - The provider.
 * @param box - Opens its key.
 * @param id - The model's id at the provider.
 * @param timeoutSeconds - How long it may take.
 * @returns The window in tokens, or null when the provider did not say. Never rejects.
 */
async function readServedWindow(
  provider: Provider,
  box: SecretBox,
  id: string,
  timeoutSeconds: number,
): Promise<number | null> {
  try {
    const answer = await fetch(propsUrl(provider, id), {
      headers: providerHeaders(provider, box),
      signal: AbortSignal.timeout(timeoutSeconds * MS_PER_SECOND),
    });
    if (!answer.ok) {
      return null;
    }
    const parsed = propsSchema.safeParse(await answer.json());
    return parsed.success ? parsed.data.default_generation_settings.n_ctx : null;
  } catch {
    return null;
  }
}

/**
 * Where a provider answers llama.cpp's `/props` for one model: at the root its `/v1` hangs off.
 *
 * @param provider - The provider.
 * @param id - The model's id at the provider. A llama.cpp router reads it; a single-model server ignores it.
 * @returns `<root>/props?model=<id>`.
 */
export function propsUrl(provider: Provider, id: string): string {
  return providerRootUrl(provider, `props?model=${encodeURIComponent(id)}`);
}
