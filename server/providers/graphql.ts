import { notFound } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { type Provider, providers } from '../db/tables/providers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';

const PROVIDERS_SDL = parse(`
  extend type Mutation {
    "Sets a provider's API key, sealed at rest; null removes it. The key is never served: read \`hasApiKey\`."
    setProviderApiKey(id: UUID!, apiKey: String): Provider!
  }
`);

/** What `setProviderApiKey` takes. */
interface SetApiKeyArgs {
  id: string;
  apiKey?: string | null;
}

/**
 * Adds the providers' hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendProviders(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, PROVIDERS_SDL);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setProviderApiKey.resolve = async (
    _parent: unknown,
    { id, apiKey }: SetApiKeyArgs,
    { db, box }: GraphQLContext,
  ): Promise<Provider> => {
    const apiKeySealed = apiKey == null || apiKey === '' ? null : box.seal(apiKey);
    const [row] = await db
      .update(providers)
      .set({ apiKeySealed, updatedAt: new Date() })
      .where(eq(providers.id, id))
      .returning();
    if (row === undefined) {
      throw notFound('Provider not found.');
    }
    return row;
  };
  return extended;
}

/** Providers in the schema: generated CRUD without the sealed key, and the mutation that sets it. */
export const providersGraphQL: SchemaExtension = {
  concept: 'providers',
  hiddenColumns: { providers: ['apiKeySealed'] },
  handWrittenTables: [],
  writeHooks: {},
  constraintMessages: { uq_providers_name: 'A provider with that name already exists.' },
  extend: extendProviders,
};
