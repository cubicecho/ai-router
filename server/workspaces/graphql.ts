import type { WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { workspaceServers } from '../db/tables/workspace-servers.ts';
import type { Workspace } from '../db/tables/workspaces.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { SchemaExtension } from '../graphql/schema-extension.ts';
import { type SetWorkspaceRunnersInput, setWorkspaceRunners } from './runners.ts';
import { extendServerOverrides } from './server-overrides.ts';

const WORKSPACES_SDL = parse(`
  "A harness and a model, picked as one of a workspace's runners."
  input RunnerPick {
    "agent-core or claude."
    harness: String!
    "agent-core: <provider>/<model>, as /v1 names it. claude: Claude Code's --model, such as sonnet."
    model: String!
  }

  extend type Mutation {
    "Replaces a workspace's runners with the picked set. A runner picked again keeps its id; each is named from its model."
    setWorkspaceRunners(workspace: String!, runners: [RunnerPick!]!): Workspace!
  }
`);

/**
 * Adds the hand-written workspace mutations.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
function extendWorkspaces(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, WORKSPACES_SDL);
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.setWorkspaceRunners.resolve = (
    _parent: unknown,
    args: SetWorkspaceRunnersInput,
    { db }: GraphQLContext,
  ): Promise<Workspace> => setWorkspaceRunners(db, args);
  return extendServerOverrides(extended);
}

/**
 * Tells the tools door's clients of workspaces whose servers were switched on or off, once the write commits.
 *
 * @param payload - The write: its rows, each with its workspace, and the resolver's context.
 */
function tellWorkspacesChanged({ rows, context, onCommit }: WriteHookPayload): void {
  const { serverSignals }: GraphQLContext = context;
  const workspaceIds: string[] = rows.map(
    (row: Pick<typeof workspaceServers.$inferSelect, 'workspaceId'>) => row.workspaceId,
  );
  onCommit(() => serverSignals.rowsChanged({ workspaceIds }));
}

/**
 * Workspaces, their servers and workers in the schema: generated CRUD. Their runners are written only by
 * `setWorkspaceRunners`; deletes stay generated. Switching a server on or off for a workspace tells the tools door's
 * clients of it. A server link's sealed env and headers are kept off the generated types and written only by
 * `setWorkspaceServerEnv` and `setWorkspaceServerHeaders`.
 */
export const workspacesGraphQL: SchemaExtension = {
  concept: 'workspaces',
  hiddenColumns: { workspaceServers: ['envSealed', 'headersSealed'] },
  handWrittenTables: ['workspaceRunners'],
  writeHooks: { workspaceServers: { after: tellWorkspacesChanged, columns: ['workspaceId'] } },
  constraintMessages: {
    uq_workspaces_slug: 'A workspace with that slug already exists.',
    ck_workspaces_slug: 'A slug is lower-case letters, digits and dashes, starting with a letter or digit.',
    uq_workspace_runners_workspace_id_name: 'The workspace already has a runner with that name.',
    ck_workspace_runners_harness: 'A runner runs on agent-core or claude.',
  },
  extend: extendWorkspaces,
};
