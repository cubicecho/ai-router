import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { USAGE_DEFAULTS } from '../defaults.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { readUsageReport, resetUsage, type UsageFilter, type UsageTotal } from './report.ts';

const USAGE_SDL = parse(`
  "What /v1 answered on one day for one provider, model and workspace: calls, and the tokens the provider reported."
  type UsageTotal {
    "The day, in UTC, as YYYY-MM-DD."
    day: String!
    providerId: UUID!
    providerName: String!
    "The model as the provider names it, such as qwen3:32b."
    model: String!
    "The workspace the calls came through (/v1/w/<slug>); null for calls on /v1 itself."
    workspaceId: UUID
    workspaceSlug: String
    "The answered (2xx) calls."
    requests: Int!
    "The input tokens the provider reported. A Float, since a sum may pass a 32-bit Int."
    inputTokens: Float!
    "The output tokens the provider reported."
    outputTokens: Float!
  }

  extend type Query {
    "What /v1 answered over the last days, today (UTC) included: one total per day, provider, model and workspace, newest first."
    usageReport(days: Int! = ${USAGE_DEFAULTS.reportDays}): [UsageTotal!]!
  }

  extend type Mutation {
    "Deletes usage counts: every one, or only a provider's or a workspace's. Answers how many totals went."
    resetUsage(providerId: UUID, workspaceId: UUID): Int!
  }
`);

/** What `usageReport` takes. */
interface UsageReportArgs {
  days: number;
}

/**
 * Adds the usage report and its reset.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendUsage(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, USAGE_SDL);
  const queries = objectType(extended, 'Query').getFields();
  queries.usageReport.resolve = (
    _parent: unknown,
    { days }: UsageReportArgs,
    { db }: GraphQLContext,
  ): Promise<UsageTotal[]> => readUsageReport(db, days);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.resetUsage.resolve = (_parent: unknown, filter: UsageFilter, { db }: GraphQLContext): Promise<number> =>
    resetUsage(db, filter);
  return extended;
}

/** The usage counts in the schema: written only by `/v1`, read through `usageReport`, deleted by `resetUsage`. */
export const usageGraphQL: SchemaExtension = {
  concept: 'usage',
  hiddenColumns: {},
  handWrittenTables: ['usage'],
  writeHooks: {},
  constraintMessages: {},
  extend: extendUsage,
};
