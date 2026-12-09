import { eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { type Provider, providers } from '../db/tables/providers.ts';

// A `<provider>/<model>` name on /v1, matched to the provider it names.

/** A `<provider>/<model>` name matched to the provider it names. */
export interface ProviderModel {
  provider: Provider;
  /** The model as the provider names it: the part after the first `/`. */
  model: string;
}

/** What separates a provider's name from its model's in a `/v1` model name. */
const PROVIDER_SEPARATOR = '/';

/**
 * Finds the provider a `<provider>/<model>` name names.
 *
 * @param db - The database.
 * @param name - The `model` a caller sent. The provider's name is the part before the first `/`.
 * @returns The provider and the model; undefined when no provider has that name, so the name may be a runner's.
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
    .where(eq(providers.name, name.slice(0, separator)));
  return provider === undefined ? undefined : { provider, model };
}
