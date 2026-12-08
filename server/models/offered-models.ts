import { and, asc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { type Provider, providers } from '../db/tables/providers.ts';
import { spaceModels } from '../db/tables/space-models.ts';

// The provider models a space offers on its /v1, named `<provider>/<model>`.

/** One provider model a space offers. */
export interface OfferedModel {
  /** The provider's name, such as `ollama`. */
  provider: string;
  /** The model as the provider names it, such as `qwen3:32b`. */
  model: string;
}

/** A `<provider>/<model>` name matched to the provider it names. */
export interface ProviderModel {
  provider: Provider;
  /** The model as the provider names it: the part after the first `/`. */
  model: string;
  /** Whether the space lists it in its models. */
  isOffered: boolean;
}

/** What separates a provider's name from its model's in a `/v1` model name. */
const PROVIDER_SEPARATOR = '/';

/**
 * Lists the provider models a space offers.
 *
 * @param db - The database.
 * @param spaceId - The space.
 * @returns Its models, by provider name, then model.
 */
export function listOfferedModels(db: DB, spaceId: string): Promise<OfferedModel[]> {
  return db
    .select({ provider: providers.name, model: spaceModels.model })
    .from(spaceModels)
    .innerJoin(providers, eq(providers.id, spaceModels.providerId))
    .where(eq(spaceModels.spaceId, spaceId))
    .orderBy(asc(providers.name), asc(spaceModels.model));
}

/**
 * Names a provider model as `/v1` does.
 *
 * @param offered - The model.
 * @returns `<provider>/<model>`.
 */
export function modelName(offered: OfferedModel): string {
  return `${offered.provider}${PROVIDER_SEPARATOR}${offered.model}`;
}

/**
 * Finds the provider a `<provider>/<model>` name names, and whether the space offers that model.
 *
 * @param db - The database.
 * @param spaceId - The space asked.
 * @param name - The `model` a caller sent. The provider's name is the part before the first `/`.
 * @returns The provider, the model and whether the space offers it; undefined when no provider has that name, so
 * the name may be a runner's.
 */
export async function findProviderModel(db: DB, spaceId: string, name: string): Promise<ProviderModel | undefined> {
  const separator = name.indexOf(PROVIDER_SEPARATOR);
  const model = name.slice(separator + 1);
  const isProviderModel = separator > 0 && model !== '';
  if (!isProviderModel) {
    return undefined;
  }
  const [provider] = await db
    .select()
    .from(providers)
    .where(eq(providers.name, name.slice(0, separator)));
  if (provider === undefined) {
    return undefined;
  }
  const [offered] = await db
    .select({ id: spaceModels.id })
    .from(spaceModels)
    .where(
      and(eq(spaceModels.spaceId, spaceId), eq(spaceModels.providerId, provider.id), eq(spaceModels.model, model)),
    );
  return { provider, model, isOffered: offered !== undefined };
}
