import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import type { WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { asc, eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { type Provider, providers } from '../db/tables/providers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { type SecretEntry, sealedAfter } from '../graphql/secret-entries.ts';
import { selectedId } from '../graphql/selected-id.ts';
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

  extend type Provider {
    "The names of the headers sent on every call to it, lower-cased. Their values are sealed and never served."
    headerNames: [String!]!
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
    "Asks a provider for its models now, on or off: GET <baseUrl>/models, with its key and headers. A failure is told in error."
    testProvider(id: UUID!): ProviderTest!
    "The models of every provider that is on, as /v1/models sees them, by name. Each list is kept for a minute; refresh asks every provider now."
    providerModels(refresh: Boolean! = false): [ProviderModelList!]!
  }

  extend type Mutation {
    "Sets a provider's API key, sealed at rest; null removes it. The key is never served: read \`hasApiKey\`."
    setProviderApiKey(id: UUID!, apiKey: String): Provider!
    """
    Replaces the headers sent on every call to a provider, each value sealed at rest: a kept name stays as it was, a
    name left out goes. Names are lower-cased; one named authorization replaces the key's.
    """
    setProviderHeaders(id: UUID!, headers: [SecretEntryInput!]!): Provider!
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

/** What `setProviderHeaders` takes. */
interface SetHeadersArgs {
  id: string;
  headers: SecretEntry[];
}

/** A provider as a generated read answers it: only the columns the query selected. */
type SelectedProvider = Partial<Provider>;

/** What an HTTP header name may hold, lower-cased: RFC 9110's token characters. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;

/** What a header value may not hold: a line break or a NUL, which would split or end the header. */
const HEADER_VALUE_BREAK = /[\r\n\0]/;

/**
 * Reads the names of a provider's headers, from the parent row when it carries them, otherwise from the database.
 *
 * @param parent - The provider as resolved.
 * @param context - The request's context.
 * @returns The names, sorted.
 */
async function headerNames(parent: SelectedProvider, { db }: GraphQLContext): Promise<string[]> {
  let entries = parent.headersSealed;
  if (entries === undefined) {
    const id = selectedId(parent, 'provider', 'headerNames');
    const [row] = await db.select({ entries: providers.headersSealed }).from(providers).where(eq(providers.id, id));
    entries = row?.entries ?? {};
  }
  return Object.keys(entries).sort();
}

/**
 * Checks the headers a write gives, and lower-cases their names, since header names are matched without case.
 *
 * @param headers - What the write gives.
 * @returns The same entries, their names lower-cased.
 * @throws BAD_USER_INPUT for a name that is no header name, a name given twice, or a value that breaks a line.
 */
function checkedHeaders(headers: readonly SecretEntry[]): SecretEntry[] {
  const seen = new Set<string>();
  return headers.map((entry) => {
    const name = entry.name.trim().toLowerCase();
    if (!HEADER_NAME.test(name)) {
      throw badInput(`"${entry.name}" is not a header name.`);
    }
    if (seen.has(name)) {
      throw badInput(`The header ${name} is given twice.`);
    }
    seen.add(name);
    const breaksLine = entry.value != null && HEADER_VALUE_BREAK.test(entry.value);
    if (breaksLine) {
      throw badInput(`The value of ${name} may not hold a line break.`);
    }
    return { ...entry, name };
  });
}

/**
 * Replaces a provider's headers, keeping the stored values the write asks to keep, and drops its kept model list.
 *
 * @param context - The request's context.
 * @param args - The provider and its headers.
 * @returns The provider as written.
 */
async function setProviderHeaders(
  { db, box, modelLists }: GraphQLContext,
  { id, headers }: SetHeadersArgs,
): Promise<Provider> {
  const entries = checkedHeaders(headers);
  const written = await db.transaction(async (tx) => {
    // Locked, so two writes that keep values never lose one another's.
    const [current] = await tx
      .select({ entries: providers.headersSealed })
      .from(providers)
      .where(eq(providers.id, id))
      .for('update');
    if (current === undefined) {
      throw notFound('Provider not found.');
    }
    const [row] = await tx
      .update(providers)
      .set({ headersSealed: sealedAfter(box, current.entries, entries), updatedAt: new Date() })
      .where(eq(providers.id, id))
      .returning();
    if (row === undefined) {
      throw notFound('Provider not found.');
    }
    return row;
  });
  // Dropped once the write has committed, so the next read asks with the new headers.
  modelLists.forget(written.id);
  return written;
}

/**
 * Adds the providers' hand-written fields.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendProviders(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, PROVIDERS_SDL);
  const providerFields = objectType(extended, 'Provider').getFields();
  providerFields.headerNames.resolve = (parent: SelectedProvider, _args: unknown, context: GraphQLContext) =>
    headerNames(parent, context);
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
    const rows = await db.select().from(providers).where(eq(providers.enabled, true)).orderBy(asc(providers.name));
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
  mutations.setProviderHeaders.resolve = (_parent: unknown, args: SetHeadersArgs, context: GraphQLContext) =>
    setProviderHeaders(context, args);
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
 * Providers in the schema: generated CRUD without the sealed key and headers, the mutations that set them, `testProvider` and
 * `providerModels`. A write drops the provider's kept model list.
 */
export const providersGraphQL: SchemaExtension = {
  concept: 'providers',
  hiddenColumns: { providers: ['apiKeySealed', 'headersSealed'] },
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
