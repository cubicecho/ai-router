# `/admin/mcp`: the management API as MCP tools

`/admin/mcp` serves part of the `/graphql` schema as MCP tools, so an agent can set the app up: workspaces, servers,
providers and runners, and read what the app is doing. It is `@cubicecho/graphql-mcp` over the same schema
instance and the same context `/graphql` runs with, so a tool answers exactly what the matching operation would.
It serves 2026-07-28 clients and 2025-era ones on the same URL. No auth: trusted networks only.

Code: `server/admin-mcp/`. The tool list, the hints and the selection depth are in `server/admin-mcp/tools.ts`.

Not to be confused with root `/mcp`, which runs agents ([mcp.md](mcp.md)), or `/mcp/w/<workspace>`, which serves a
workspace's servers' tools ([tools.md](tools.md)).

## Connect

```bash
claude mcp add --transport http ai-router-admin http://<host>:3000/admin/mcp
```

Settings → General shows the URL and this command.

## The tools

A curated list, not the whole generated CRUD. Tool names are the GraphQL fields in snake case.

| Reads | |
| --- | --- |
| `workspaces` | With their server links, runners and workers. |
| `servers` | Whether each is on, the names of its env and headers, its runtime (state, pid, calls, last error) and its workspaces. |
| `server_activity` | One server's newest calls, newest first (20 unless asked), by method and outcome. |
| `providers` | With `hasApiKey` and `headerNames`. |
| `pools`, `pool_load` | Each pool with its targets in order; a pool's targets' calls in flight and last outcome now. |
| `machines`, `workers` | A machine's workers; a worker's machine, harnesses, whether it is online, and its workspaces. |
| `tasks`, `runs` | Read-only: tasks are started on root `/mcp`. |
| `usage_report` | What `/v1` answered, per day, provider, model and workspace. |
| `test_provider` | Asks a provider for its models now, with its key and headers. |

| Writes | |
| --- | --- |
| `create_server`, `update_server`, `delete_server` | A server's name, kind, command, args or URL, isolation, and whether it is on. |
| `set_server_env`, `set_server_headers` | Replace a server's env or headers, each value sealed at rest. |
| `restart_server`, `test_server` | Close a server's connection and child; connect to it as saved and list its tools. |
| `clear_server_activity` | Forget a server's activity. |
| `create_workspace`, `update_workspace`, `delete_workspace` | A workspace's name and slug. |
| `create_workspace_server`, `delete_workspace_server` | Link a server to a workspace, or unlink it. |
| `set_workspace_server_env`, `set_workspace_server_headers`, `set_workspace_server_overrides` | A workspace's overrides of a linked server: env and headers (sealed at rest), args and URL ([tools.md](tools.md)). |
| `set_workspace_runners` | Replace a workspace's runners. |
| `create_provider`, `update_provider` | A provider's name, base URL and whether it is on. |
| `set_provider_api_key`, `set_provider_headers` | Set or remove a provider's key; replace its headers. Sealed at rest. |
| `save_pool` | Make or change a pool, replacing its targets. |

Left out on purpose: `setFeatures` (switching parts stays a person's choice, in Settings → General), deleting
providers, pools, machines, workers, tasks and runs, `callServerTool`, `readServerResource` and `getServerPrompt` (an agent
reaches a server's tools through `/mcp/w/<workspace>`), and the bulk `*s` and `*Many` forms.

## Secrets

A sealed value can be written through a tool and never read back. The schema has no field that serves one
(`hiddenColumns` in each concept's `graphql.ts`); reads give only `hasApiKey`, `envNames` and `headerNames`.
`tests/admin-mcp/door.test.ts` writes a key, env and headers, then checks that no tool answer and no tool listing
holds them, or names a sealed column.

## Size

graphql-mcp builds each tool's selection itself. The kit's `toolOptions` keep it to a row's own fields (depth 1);
`workspaces`, `machines`, `workers` and `test_server` go one level deeper, for what each row is linked to. `servers` is
a hand-written operation (`ADMIN_OPERATIONS`): its runtime and workspaces, but not its `activity`, whose recent calls
would fill the answer. `server_activity` reads those for one server, as many as asked for.
The listing stays inside server-kit's `MCP_DEFAULTS` budgets, which the test checks.

## Parts

`/admin/mcp` is management, as `/graphql` is: it is served whatever parts are on, and its tools don't change with
them. A tool whose part is off still reads and writes the setup; the part's doors answer 404.
