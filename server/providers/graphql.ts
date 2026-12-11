import { notFound } from '@cubicecho/server-kit/graphql';
import type { WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { asc, eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { type Provider, providers } from '../db/tables/providers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import type { ModelList } from './ask-models.ts';
import { type ProviderTest, testProvider } from './test-provider.ts';
import { ModelListSkip } from './vocabulary.ts';

const PROVIDERS_SDL = parse(`
  "What a provider said when asked for its models."
  type ProviderTest {
    "Whether it answered with a model list."
    ok: Boolean!
    "The models it lists, by its own names, such as qwen3:32b. Empty when it failed."
    models: [String!]!
    "Why it failed; null when it answered."
    error: String
  }

  "Why a provider's models are left out of /v1/models."
  enum ModelListSkipReason {
    ${Object.values(ModelListSkip).join('\n    ')}
  }

  "Why a provider's models are left out of /v1/models, and what it said."
  type ModelListSkipped {
    reason: ModelListSkipReason!
    "What happened, for a person, such as: The provider answered 401 Unauthorized."
    message: String!
  }

  "One model a provider lists."
  type ProviderModel {
    "The model as the provider names it, such as qwen3:32b. On /v1 it is <provider>/<id>."
    id: String!
    "The window it is served in, in tokens, when the provider says (llama.cpp's /props); null otherwise."
    contextLength: Int
  }

  "A provider's models as /v1/models sees them."
  type ProviderModelList {
    provider: Provider!
    "Its models, in its order. Empty when it was skipped."
    models: [ProviderModel!]!
    "Why /v1/models leaves it out; null when it answered."
    skipped: ModelListSkipped
  }

  extend type Query {
    "Asks a provider for its models now (GET <baseUrl>/models, with its key). A failure is told in error."
    testProvider(id: UUID!): ProviderTest!
    "Every provider's models as /v1/models sees them, by name. Each list is kept for a minute; refresh asks every provider now."
    providerModels(refresh: Boolean! = false): [ProviderModelList!]!
  }

  extend type Mutation {
    "Sets a provider's API key, sealed at rest; null removes it. The key is never served: read \`hasApiKey\`."
    setProviderApiKey(id: UUID!, apiKey: String): Provider!
  }
`);

/** What `testProvider` takes. */
interface TestProviderArgs {
  id: string;
}

/** What `providerModels` takes. */
interface ProviderModelsArgs {
  refresh: boolean;
}

/** A provider's models as `/v1/models` sees them. */
interface ProviderModelList extends ModelList {
  provider: Provider;
}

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
  const queries = objectType(extended, 'Query').getFields();
  queries.testProvider.resolve = async (
    _parent: unknown,
    { id }: TestProviderArgs,
    { db, box }: GraphQLContext,
  ): Promise<ProviderTest> => {
    const [row] = await db.select().from(providers).where(eq(providers.id, id));
    if (row === undefined) {
      throw notFound('Provider not found.');
    }
    return testProvider(row, box);
  };
  queries.providerModels.resolve = async (
    _parent: unknown,
    { refresh }: ProviderModelsArgs,
    { db, modelLists }: GraphQLContext,
  ): Promise<ProviderModelList[]> => {
    const rows = await db.select().from(providers).orderBy(asc(providers.name));
    const lists = await Promise.all(rows.map((provider) => modelLists.read(provider, { refresh })));
    return rows.flatMap((provider, index) => {
      const list = lists[index];
      return list === undefined ? [] : [{ provider, ...list }];
    });
  };
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setProviderApiKey.resolve = async (
    _parent: unknown,
    { id, apiKey }: SetApiKeyArgs,
    { db, box, modelLists }: GraphQLContext,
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
    modelLists.forget(row.id);
    return row;
  };
  return extended;
}

/**
 * Drops the model lists of the providers a write changed or deleted, once it commits.
 *
 * @param payload - The write: its rows, each with its id, and the resolver's context.
 */
function forgetModelLists({ rows, context, onCommit }: WriteHookPayload): void {
  const { modelLists }: GraphQLContext = context;
  const ids: string[] = rows.map((row: Pick<Provider, 'id'>) => row.id);
  onCommit(() => {
    for (const id of ids) {
      modelLists.forget(id);
    }
  });
}

/**
 * Providers in the schema: generated CRUD without the sealed key, the mutation that sets it, `testProvider` and
 * `providerModels`. A write drops the provider's kept model list.
 */
export const providersGraphQL: SchemaExtension = {
  concept: 'providers',
  hiddenColumns: { providers: ['apiKeySealed'] },
  handWrittenTables: [],
  writeHooks: {
    providers: {
      update: { after: forgetModelLists, columns: ['id'] },
      delete: { after: forgetModelLists, columns: ['id'] },
    },
  },
  constraintMessages: { uq_providers_name: 'A provider with that name already exists.' },
  extend: extendProviders,
};
