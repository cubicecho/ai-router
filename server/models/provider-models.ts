import { and, asc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { type Provider, providers } from '../db/tables/providers.ts';
import { testProvider } from '../providers/test-provider.ts';
import type { SecretBox } from '../secrets/secret-box.ts';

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
 * Asks every provider that is on for its models, all at once, each with its own key and headers.
 *
 * @param db - The database.
 * @param box - Opens each provider's key, for its own call only.
 * @param timeoutSeconds - How long each provider may take. One that fails or takes longer is left out.
 * @returns The models, by provider name, each in the order its provider listed them.
 */
export async function listProviderModels(db: DB, box: SecretBox, timeoutSeconds: number): Promise<ListedModel[]> {
  const rows = await db.select().from(providers).where(eq(providers.enabled, true)).orderBy(asc(providers.name));
  const answers = await Promise.all(
    rows.map((provider) => testProvider(provider, box, { testTimeoutSeconds: timeoutSeconds })),
  );
  return rows.flatMap((provider, index) =>
    (answers[index]?.models ?? []).map((model) => ({
      id: `${provider.name}${PROVIDER_SEPARATOR}${model}`,
      ownedBy: provider.name,
    })),
  );
}

/**
 * Finds one model as `/v1/models` lists it, asking only the provider its name names.
 *
 * @param db - The database.
 * @param box - Opens the provider's key.
 * @param name - `<provider>/<model>`.
 * @param timeoutSeconds - How long the provider may take to list its models.
 * @returns The model; undefined when no provider has that name, or the provider doesn't list it or fails to answer.
 */
export async function findListedModel(
  db: DB,
  box: SecretBox,
  name: string,
  timeoutSeconds: number,
): Promise<ListedModel | undefined> {
  const providerModel = await findProviderModel(db, name);
  if (providerModel === undefined) {
    return undefined;
  }
  const { provider, model } = providerModel;
  const { models } = await testProvider(provider, box, { testTimeoutSeconds: timeoutSeconds });
  return models.includes(model) ? { id: name, ownedBy: provider.name } : undefined;
}
