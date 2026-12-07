# AGENTS.md — ai-router

ai-router is **one UI over three services deployed elsewhere**: agent-router (agents, runs, workspaces, workers),
llm-router (model providers, pools, usage) and mcp-router (MCP servers and their workspaces). It owns no data. A small
server of its own keeps each service's credential and forwards only the UI's own GraphQL operations, so the browser
never holds a service's address or key.

It takes Symphony's ideas (`../symphony`: upstreams with server-side credentials, cached schemas, a checked proxy)
and hard-codes them for this one case. The three upstreams, their schemas, their operations and their pages are code,
not configuration.

- **Concepts, actors, flow and invariants:** [`_agents/domain-model.md`](_agents/domain-model.md). Use its terms.
- **Decisions and what comes next:** [`PLAN.md`](PLAN.md), then the GitHub issues.
- **The services' own docs:** `../agent-router/_agents/docs/`, `../llm-router/README.md`,
  `../mcp/mcp-router/docs/api.md`.
- **How cubicecho UIs are built:** the `cubicecho_frontend`, `cubeui`, `cubicecho_typescript` and `coding-standards`
  skills on the skills server. Load them before writing UI code.

## Stack and layout

Node 26 running TypeScript directly, Express 5, `jose` for sessions, `@cubicecho/server-kit/http` for static files,
shutdown and statuses. React 19 on Vite, Tailwind v4, cubeui components in `web/components/` (vendored in
`web/components/ui/`), TanStack Router, Query and Form, GraphQL codegen. Vitest. No database.

| Path | Holds |
| --- | --- |
| `server/upstreams.ts` | the three upstreams: ids, env variables, how each takes its credential |
| `server/config.ts` | everything read from the environment, once |
| `server/operations.ts` | the catalogue: each upstream's operations, read at boot from `web/graphql/<upstream>/` |
| `server/proxy.ts` | the door, `POST /api/<upstream>/graphql`, and its SSE streaming |
| `server/auth.ts` | OIDC sign-in with PKCE, the session cookie, `SECURE_LOCAL_NET`, the guard on `/api` |
| `server/status.ts` | `/api/upstreams`: whether each is set up and answering |
| `server/app.ts`, `server/index.ts` | the Express app, and boot |
| `server/defaults.ts`, `server/consts.ts` | the server's tunable values, grouped by what they tune, and the facts its modules share |
| `server/errors.ts`, `server/vocabulary.ts` | the door's error codes and `errorBody`, and the protocol words several modules share |
| `schemas/<upstream>.graphql` | each upstream's committed schema |
| `web/graphql/<upstream>/` | the UI's operations, per upstream |
| `web/routes/<upstream>/` | each area's pages and its `routes.tsx` |
| `web/agents`, `web/runs`, `web/workers`, `web/workspaces`, `web/keys` | the Agents area's components (agent-router) |
| `web/models` | the Models area's components (llm-router) |
| `web/tools` | the Tools area's components (mcp-router) |
| `web/upstreams` | the upstreams' state, the overview's pieces, the gate on an area |
| `web/lib` | the client (`gql.ts`, `subscribe.ts`), the session, shared helpers |
| `web/defaults.ts`, `web/consts.ts` | the UI's tunable values, grouped by what they tune, and the facts its modules share |
| `tests/server`, `tests/web` | Vitest |

## Commands

```bash
npm run dev           # server on :3001 (watch) + Vite on :3000
npm run check         # codegen, biome, tsc
npm test              # vitest
npm run codegen       # typed documents from the committed schemas; CODEGEN_UPSTREAM=<id> for one
npm run schemas:pull  # refresh schemas/ from the deployments the env names; commit the result
docker compose up
```

## Things that are easy to get wrong

- **The browser talks only to this server.** Never put an upstream's URL or credential in the UI, a response, a log
  line the UI shows, or an error. Show an endpoint as a path relative to its service (`/w/<slug>/v1`, `/mcp/<name>`).
- **Only named operations from `web/graphql/<upstream>/` are forwarded.** Add one there, run codegen, and call it
  with `request('<upstream>', SomeDocument, variables)`. The server reads the files at boot, so the Docker image copies
  `web/graphql`. Never forward a query text from the browser, and never add a passthrough.
- **One upstream per document.** A document is typed from one schema and sent to one upstream. Import it from
  `@/__generated__/<upstream>` and pass that same upstream to `request`. Areas never import each other's components.
- **Query keys start with the upstream** (`['llm-router', 'pools']`), so two areas never share a cache entry.
- **A schema change upstream is a commit here:** `npm run schemas:pull` against a deployment, commit
  `schemas/`, then fix what codegen and `tsc` report. The operations test validates every operation against it.
- **Each upstream keeps its words.** Three services each have "workspaces" and "providers"; each area shows its
  own, and nothing joins them across services.
- **The credential decides what a page can do.** mcp-router's "can manage" key reaches servers, workspaces and
  registries, never its settings, people or keys; agent-router's admin token reaches everything there; llm-router has
  no auth. Build only what the credential reaches.
- **Every person acts with every credential.** There are no roles here. Sign-in is whoever the OIDC provider
  allows; `SECURE_LOCAL_NET` lets anyone on the network in.
- **The server stores nothing.** A session is a signed cookie. Don't add a database for a feature: it belongs in an
  upstream.
- **Error formats:** the door answers GraphQL's `{ errors: [{ message, extensions: { code } }] }`, its own codes
  being `UNAUTHENTICATED`, `UNKNOWN_OPERATION`, `UPSTREAM_UNSET`, `UPSTREAM_FAILED`, `NOT_FOUND`, `BAD_REQUEST`
  (a body that isn't JSON or is too large) and `INTERNAL_SERVER_ERROR` (logged here, never detailed); an upstream's
  answer is relayed unchanged. Every error, thrown anywhere, answers in this format, never as HTML.

## Git

- Conventional Commits; semantic-release derives versions and image tags from them on `main`.
- No `Co-Authored-By` trailers or other AI attribution.
- `npm run check && npm test` before every commit.
- A commit that changes a concept, an actor or an invariant updates `_agents/domain-model.md` in the same commit.
