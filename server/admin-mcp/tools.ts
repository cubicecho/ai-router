import type { SelectionDepth } from '@cubicecho/graphql-mcp';
import { MCP_DEFAULTS } from '@cubicecho/server-kit/mcp';

// What `/admin/mcp` offers: the management part of /graphql, curated. A listing, not a lock: the app has no auth, so
// /graphql itself serves every field to anyone who reaches the port.

/**
 * The GraphQL fields served as tools, beside {@link ADMIN_OPERATIONS}. Reads of the setup (workspaces, providers,
 * machines and workers), tasks, runs and usage read-only, and the writes that set the app up. Never a field that
 * answers with a sealed value: none of the schema does, and the printed-schema test holds that.
 */
export const ADMIN_TOOLS: readonly string[] = Object.freeze([
  'Query.workspaces',
  'Query.providers',
  'Query.pools',
  'Query.poolLoad',
  'Query.machines',
  'Query.workers',
  'Query.tasks',
  'Query.runs',
  'Query.usageReport',
  'Query.testProvider',
  'Mutation.createServer',
  'Mutation.updateServer',
  'Mutation.deleteServer',
  'Mutation.setServerEnv',
  'Mutation.setServerHeaders',
  'Mutation.restartServer',
  'Mutation.clearServerActivity',
  'Mutation.testServer',
  'Mutation.createWorkspace',
  'Mutation.updateWorkspace',
  'Mutation.deleteWorkspace',
  'Mutation.createWorkspaceServer',
  'Mutation.deleteWorkspaceServer',
  'Mutation.setWorkspaceServerEnv',
  'Mutation.setWorkspaceServerHeaders',
  'Mutation.setWorkspaceServerOverrides',
  'Mutation.setWorkspaceRunners',
  'Mutation.createProvider',
  'Mutation.updateProvider',
  'Mutation.setProviderApiKey',
  'Mutation.setProviderHeaders',
  'Mutation.savePool',
]);

/**
 * The tools written by hand: \`servers\`, with its runtime and workspaces but not its activity, whose recent calls would
 * fill the answer; and `server_activity`, one server's recent calls, as many as asked for.
 */
export const ADMIN_OPERATIONS = `
# Every MCP server: how it is reached, whether it is on, the names of its env and headers (never their values), its
# runtime and the workspaces it is in. Turn one on or off with \`update_server\`'s \`enabled\`. Set env with
# \`set_server_env\` and headers with \`set_server_headers\`.
query servers(
  # Which servers: such as \`{ name: { eq: "notes" } }\`.
  $where: ServerFilters
  $orderBy: ServerOrderBy
  $limit: Int
  $offset: Int
) {
  servers(where: $where, orderBy: $orderBy, limit: $limit, offset: $offset) {
    id
    name
    kind
    command
    args
    url
    isolation
    enabled
    envNames
    headerNames
    createdAt
    updatedAt
    runtime { state pid startedAt toolCount callCount handles lastCallAt lastError }
    workspaces { id slug name }
  }
}

# One server's newest calls through a workspace's door and tries by hand, newest first. Kept in memory, so lost on
# restart; never its sealed env or headers. Forget them with \`clear_server_activity\`.
query serverActivity(
  # The server, from \`servers\`.
  $id: UUID!
  # How many calls, newest first.
  $limit: Int = 20
  # Only this MCP method: tools/call, resources/read, prompts/get or completion/complete.
  $method: String
  # Only the calls that worked (true) or failed (false).
  $ok: Boolean
) {
  servers(where: { id: { eq: $id } }) {
    id
    name
    activity(limit: $limit, method: $method, ok: $ok) {
      id at durationMs method target via workspace ok error params result
    }
  }
}
`;

/**
 * The fields answered one level deeper than the kit's depth: what each row is linked to (a workspace's servers, runners
 * and workers, a machine's workers, a worker's machine, a pool's targets), and a server test's tools.
 */
const NESTED_READS: ReadonlySet<string> = new Set(['workspaces', 'machines', 'workers', 'pools', 'testServer']);

/** How deep a tool's answer goes: one level below its rows for {@link NESTED_READS}, the kit's depth otherwise. */
export const ADMIN_SELECTION_DEPTH: SelectionDepth = (field) =>
  NESTED_READS.has(field.name) ? MCP_DEFAULTS.selectionDepth + 1 : MCP_DEFAULTS.selectionDepth;

/** Orientation for generated fields, which only describe themselves as "the \`servers\` query". Keyed by tool name. */
export const ADMIN_HINTS: Readonly<Record<string, string>> = Object.freeze({
  workspaces:
    'Every workspace: the servers whose tools it serves at /mcp/w/<slug>, its runners (the agents on root /mcp), and the workers listed in it. Link a server with `create_workspace_server`; replace its runners with `set_workspace_runners`.',
  providers:
    'Every model provider: its base URL, whether a key is set (`hasApiKey`) and its header names, never the values. Set a key with `set_provider_api_key`; check one with `test_provider`.',
  pools:
    'Every pool: one model name on /v1 over several providers’ models (its targets, in order), with its strategy, affinity and max load factor. Write one with `save_pool`; see its targets’ live load with `pool_load`.',
  pool_load:
    'A pool’s targets now: each one’s calls in flight and how its last call ended. Kept in memory, so lost on restart.',
  save_pool:
    'Makes a pool (no id) or changes one, replacing its targets with the ones given, in order. Its name is a model on /v1: no `/`, and no provider’s name.',
  machines: 'Every machine workers run on, with its workers.',
  workers: 'Every worker: its machine, harnesses, whether it is online, and the workspaces it is listed in.',
  tasks: 'Tasks, read-only: started on root /mcp with `run_agent`, not here.',
  runs: 'Runs, read-only: each time a worker took a task, with its outcome.',
  usage_report: 'Requests and tokens through /v1, per day, provider, model and workspace.',
  set_server_env: 'Replaces a server’s env. Values are sealed at rest and never served back: reads give `envNames`.',
  set_server_headers:
    'Replaces a server’s headers. Values are sealed at rest and never served back: reads give `headerNames`.',
  set_workspace_server_env:
    'Replaces the env one workspace sets over a server’s, name by name. Values are sealed at rest and never served back: reads give `envNames`. Any override runs the server on an instance of the workspace’s own.',
  set_workspace_server_headers:
    'Replaces the headers one workspace sets over a server’s, name by name. Values are sealed at rest and never served back: reads give `headerNames`.',
  set_workspace_server_overrides:
    'Sets the args and url one workspace runs a server with in place of the server’s; null keeps the server’s.',
  set_provider_api_key: 'Sets or removes a provider’s key. It is sealed at rest; reads give only `hasApiKey`.',
  set_provider_headers:
    'Replaces a provider’s headers. Values are sealed at rest and never served back: reads give `headerNames`.',
  restart_server: 'Closes a server’s connection and child, so the next call starts it afresh with what is saved.',
  delete_workspace: 'Deletes a workspace with its links, runners and tasks. Its servers stay.',
});
