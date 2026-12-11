import { and, asc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { type Provider, providers } from '../db/tables/providers.ts';
import type { ProviderModelEntry } from '../providers/ask-models.ts';
import type { ModelLists } from '../providers/model-lists.ts';

// The `<provider>/<model>` names on /v1: every provider's models, and the provider a name names.

/** A `<provider>/<model>` name matched to the provider it names. */
export interface ProviderModel {
  provider: Provider;
  /** The model as the provider names it: the part after the first `/`. */
  model: string;
}

/** A model as `/v1/models` lists it. */
export interface ListedModel {
  /** `<provider>/<model>`. */
  id: string;
  /** The provider's name. */
  ownedBy: string;
  /** The window it is served in, in tokens, when its provider says (llama.cpp); null otherwise. */
  contextLength: number | null;
}

/** What separates a provider's name from its model's in a `/v1` model name. */
const PROVIDER_SEPARATOR = '/';

/**
 * Finds the provider a `<provider>/<model>` name names.
 *
 * @param db - The database.
 * @param name - The `model` a caller sent. The provider's name is the part before the first `/`.
 * @returns The provider and the model; undefined when the name is no `<provider>/<model>`, or no provider that is on
 *   has that name.
 */
export async function findProviderModel(db: DB, name: string): Promise<ProviderModel | undefined> {
  const separator = name.indexOf(PROVIDER_SEPARATOR);
  const model = name.slice(separator + 1);
  const isProviderModel = separator > 0 && model !== '';
  if (!isProviderModel) {
    return undefined;
  }
  const [provider] = await db
    .select()
    .from(providers)
    .where(and(eq(providers.name, name.slice(0, separator)), eq(providers.enabled, true)));
  return provider === undefined ? undefined : { provider, model };
}

/**
 * The models of every provider that is on, each provider's list read through the model lists, all at once.
 *
 * @param db - The database.
 * @param modelLists - Each provider's list, kept for a while.
 * @returns The models, by provider name, each in the order its provider listed them. A provider that was skipped
 *   (it failed, refused its key or took too long) is left out.
 */
export async function listProviderModels(db: DB, modelLists: ModelLists): Promise<ListedModel[]> {
  const rows = await db.select().from(providers).where(eq(providers.enabled, true)).orderBy(asc(providers.name));
  const lists = await Promise.all(rows.map((provider) => modelLists.read(provider)));
  return rows.flatMap((provider, index) => (lists[index]?.models ?? []).map((model) => listedModel(provider, model)));
}

/**
 * Finds one model as `/v1/models` lists it, reading only the list of the provider its name names.
 *
 * @param db - The database.
 * @param modelLists - Each provider's list, kept for a while.
 * @param name - `<provider>/<model>`.
 * @returns The model; undefined when no provider has that name, or the provider doesn't list it or was skipped.
 */
export async function findListedModel(db: DB, modelLists: ModelLists, name: string): Promise<ListedModel | undefined> {
  const providerModel = await findProviderModel(db, name);
  if (providerModel === undefined) {
    return undefined;
  }
  const { provider, model } = providerModel;
  const { models } = await modelLists.read(provider);
  const entry = models.find(({ id }) => id === model);
  return entry === undefined ? undefined : listedModel(provider, entry);
}

/**
 * A provider's model as `/v1/models` lists it.
 *
 * @param provider - The provider.
 * @param entry - The model as the provider lists it.
 * @returns The model, named `<provider>/<model>`.
 */
function listedModel(provider: Provider, { id, contextLength }: ProviderModelEntry): ListedModel {
  return { id: `${provider.name}${PROVIDER_SEPARATOR}${id}`, ownedBy: provider.name, contextLength };
}
