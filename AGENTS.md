# AGENTS.md — ai-router

ai-router is **one router and remote agent provider**: every provider's models on `/v1`, a workspace's MCP tools on
`/mcp/w/<workspace>`, and its agents (tools × runner) on root `/mcp`, whose loops run on workers on
people's machines. Providers, servers and runners are set up once, in the app. It is a greenfield rewrite:
the first plan is [`_agents/design/one-app.md`](_agents/design/one-app.md), reshaped by
[`_agents/design/round-4-contracts.md`](_agents/design/round-4-contracts.md); what the code does now is the domain model
and `_agents/docs/`, and the worker's wire is in [`_agents/design/worker-protocol.md`](_agents/design/worker-protocol.md).

- **Concepts, actors and invariants:** [`_agents/domain-model.md`](_agents/domain-model.md). Use its words: Workspace,
  Agent, Task, Run, Worker, Machine, Harness, Provider, Pool, Server, Runner.
- **How cubicecho code is built:** the `cubicecho-backend`, `cubicecho-server-kit`, `cubicecho_typescript`,
  `coding-standards`, `cubicecho_frontend` and `cubeui` skills. Load them before writing code.

## Stack

Node 26 running TypeScript directly, Express 5, graphql-yoga, Drizzle (1.0 rc, `postgres` driver) on Postgres 18,
`@vantreeseba/drizzle-graphql` for the generated schema, `@cubicecho/graphql-mcp` for `/admin/mcp`,
`@cubicecho/server-kit` for database boot, columns, errors, operation limits, health, shutdown and static files.
React 19 on Vite, Tailwind v4, cubeui (vendored in `web/components/`), TanStack Router, Query and Form, GraphQL
codegen. Vitest on PGlite with the real migrations.

## Layout

| Path | Holds |
| --- | --- |
| `server/index.ts` | boot only: config, `prepareDatabase`, migrations, first start, listen, `stopOnSignals` |
| `server/app.ts` | `createApp(deps)`: `/graphql`, `/healthz`, the doors, the web app. Never listens |
| `server/config.ts` | the environment, read once by `index.ts` (zod); `ROOT`, `version()` |
| `server/defaults.ts`, `server/consts.ts` | tunables grouped by concept (`<CONCEPT>_DEFAULTS`), and shared facts |
| `server/first-start.ts` | what every start does after migrating: the sealing key, the `default` workspace and the built-in `agents` server |
| `server/db/` | `client.ts` (`DB`, `openDatabase`, `MIGRATIONS`), `schema.ts`, `relations.ts`, `tables/` (one table per file), `vocabulary-column.ts`, `errors.ts` |
| `server/graphql/` | `build-schema.ts` (`createSchema`), `extensions.ts` (`SCHEMA_EXTENSIONS`), `schema-extension.ts` (the `SchemaExtension` type), `handler.ts`, `context.ts`, helpers |
| `server/<concept>/` | `providers`, `pools`, `servers`, `workspaces`, `tasks`, `runs`, `workers`, `usage` (what `/v1` answered, counted), and `app` (the parts switched on and off, `featureGate`): each concept's `graphql.ts`, `vocabulary.ts`, doors and logic |
| `server/models/`, `server/tools/` | the `/v1` door (every provider's models and pools, again under `/v1/w/<workspace>`) and the `/mcp/w/<workspace>` door (a workspace's tools, prompts and resources) |
| `server/agents/` | the agent catalogue (`catalogue.ts`): a workspace's runners as agents, for root `/mcp` |
| `server/agent-tools/` | root `/mcp`: `list_agents`, `run_agent`, and MCP's Tasks extension as an `McpExtension`; the same tools as the built-in `agents` server a workspace's `/mcp/w/<workspace>` serves in-process |
| `server/admin-mcp/` | `/admin/mcp`: the management API as MCP tools, through `@cubicecho/graphql-mcp` over `/graphql`'s schema and context; `tools.ts` is the curated list |
| `server/secrets/` | `secret-box.ts` (AES-256-GCM sealing), `sealing-key.ts` |
| `server/http/` | what the doors share: `read-body.ts` (a zod-checked body, or 400), `event-stream.ts` (an SSE answer with a heartbeat) |
| `drizzle/` | the generated migrations, committed |
| `schema.graphql` | the printed schema (`npm run codegen`), committed so a change shows in review |
| `scripts/write-schema.ts` | prints it |
| `web/` | the UI: `main.tsx`, `router.tsx`, `shell/` (the frame: the workspaces in the sidebar, Settings and its tabs), `routes/` (one file per page), `<concept>/` (its `.graphql` operations, query keys, components), `lib/gql.ts` (the client), `components/` (cubeui, vendored) |
| `tests/` | Vitest, in the same folders as `server/`: `helpers.ts` (PGlite), `graphql-client.ts`; `e2e/` runs the app on a port with the real worker, a scripted provider and the stdio MCP fixture |
| `protocol/worker.ts` | the worker wire's zod schemas, shared with the worker |
| `Dockerfile.worker`, `docker-compose.workers.example.yml` | the worker's image (`WITH_CLAUDE=1` adds Claude Code) and two workers on one machine; `docker-compose.yml`'s `worker` profile runs one beside the app |
| `skills/` | agent skills for running ai-router, one folder each (`SKILL.md` and its files): `deploy-docker-worker` |
| `ai-router-worker/`, `tests/ai-router-worker/` | the worker package, `@cubicecho/ai-router-worker`. It imports only itself, agent-core and `protocol/` |

## Adding to the GraphQL schema

The CRUD is generated from the tables. Each concept folder owns one `SchemaExtension` in `server/<concept>/graphql.ts`
(`providersGraphQL`, `poolsGraphQL`, `serversGraphQL`, `workspacesGraphQL`, `tasksGraphQL`, `runsGraphQL`, `workersGraphQL`, `usageGraphQL`, `appGraphQL`):

- `hiddenColumns`: columns kept off the generated types and inputs (every sealed secret);
- `handWrittenTables`: tables with no generated create or update (the doors or hand-written mutations write them);
- `writeHooks`: drizzle-graphql `onWrite` hooks by table;
- `constraintMessages`: what a broken unique index or check constraint is told as, by its name;
- `extend(schema)`: SDL through `extendSchema`, then resolvers set with `objectType(schema, 'Type').getFields()`.

Put hand-written resolvers in files of the concept's folder and wire them into its `extend`. `server/graphql/extensions.ts`
changes only when a new concept folder appears. Then `npm run codegen` and commit `schema.graphql`.

## Commands

```bash
npm run dev          # server on :3001 (watch) + Vite on :3000; needs DATABASE_URL (.env)
npm run db:up        # Postgres 18 on 127.0.0.1:5442
npm run check        # codegen (schema.graphql + web types), biome (writes fixes), tsc
npm test             # vitest on PGlite
npm run db:generate  # the next migration after a table change; commit it
npm run build        # codegen + the web bundle
docker compose up    # the app and Postgres
docker compose --profile worker up  # and a worker beside them
```

## Things that are easy to get wrong

- **No auth in the MVP.** Nothing checks a caller. Don't add a half-measure (a token here, a header there); auth is a
  later decision for the whole app. Docs say "trusted network only".
- **Sealed secrets never leave.** A provider's key and a server's env and headers are sealed with the sealing key
  before they are stored, never served, never logged. GraphQL serves only `hasApiKey`, `envNames` and `headerNames`,
  and writes them through `setProviderApiKey`, `setServerEnv` and `setServerHeaders`. A new secret column goes in its
  concept's `hiddenColumns`; `tests/providers/graphql.test.ts` checks the printed schema for sealed names.
- **Workers only use the doors.** A claim answers `modelsPath` (`/v1/w/<workspace>`) and `mcpPath`
  (`/mcp/w/<workspace>`), which the worker puts under its own `AI_ROUTER_URL`; never a provider key or a server
  config. The app never says its own address.
- **Vocabularies are `as const` objects** in the concept's `vocabulary.ts` (`TaskStatus`, `RunStatus`, `Harness`,
  `MessageRole`, `ServerKind`). A stored one is a `text` column with `wordsOf(...)` and a `ck_<table>_<column>` check
  built by `isWordOf(...)`. Adding a word is a migration.
- **Migrations are generated and committed.** Edit a table, `npm run db:generate`, review the SQL. Never edit one
  that has shipped.
- **Only `server/index.ts` reads the environment** (through `readConfig`). Everything else is handed what it needs.
- **The `settings` row is the server's**: excluded from the schema; it holds the generated sealing key and the parts' switches, which only `app.features` and `setFeatures` read and write.

## Always

- `npm run check && npm test` before every commit.
- Conventional Commits.
- A commit that changes a concept, an actor or an invariant updates `_agents/domain-model.md`.

## Ask first

- A new dependency (the design names `node-pty` and xterm.js for step 4).
- A change to `.releaserc.json` or `release.yml`.

## Never

- `Co-Authored-By` trailers or other AI attribution.
- Edit the version or `CHANGELOG.md`: releases write those.
- Commit what is generated, other than `drizzle/` and `schema.graphql`: `web/__generated__/`, `dist/`.
