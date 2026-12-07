# ai-router — plan

ai-router was a single server holding agents, models and tools. Those halves now run as their own services:
**agent-router**, **llm-router** and **mcp-router**. ai-router is the UI over deployments of all three (decided
2026-12-05). The server code, migrations, worker package and `run-as-child` were removed; they live on in the
services, and in this repo's history up to 0.29.

## Decisions

- **UI only, no database.** Everything the UI shows lives in a service. The server keeps credentials and forwards
  operations, and stores nothing.
- **Symphony's ideas, hard-coded.** Symphony registers upstreams at runtime, caches their schemas, and checks each
  module's documents against them. Here the three upstreams are fixed in code. Their schemas are committed
  snapshots (`schemas/`), and their operations are files typed at build time. The server forwards only those
  operations, by name, so the browser cannot send a service anything else.
- **Pages are written, not generated.** Each area has its own pages over its own service's schema, in this app's
  style, taking behaviour from the service's own UI where it has one.
- **Each service keeps its words and its boundaries.** No field joins two services (an agent's usage from
  llm-router, a workspace's MCP servers from mcp-router). That would need the links layer #75 described. It waits
  until the services agree on shared ids.
- **Sign-in is OIDC with PKCE, sessions in a signed cookie,** or `SECURE_LOCAL_NET` on a private network. Every
  signed-in person acts with every credential. Roles wait until someone needs them.
- **One credential per service, from the environment:** agent-router's admin token, a "can manage" API key from
  mcp-router, and llm-router's token once it has auth.
- **Subscriptions are streamed through.** agent-router's `runEvents` is the only one. The proxy relays its SSE as it
  comes.

## How to change a service's part

1. `npm run schemas:pull` with the service's URL and credential in the environment, then commit `schemas/`.
2. Write or change operations in `web/graphql/<upstream>/`, then run `npm run codegen`.
3. Fix whatever `npm run check` reports, and the area's pages.

## Later

- Links across services: a workspace's agents, models and tools together (#105; supersedes the UI half of #75 and #74).
- Roles from OIDC groups, so a viewer can't change things (#104).
- What each service's schema lacks for this UI: agent-router#32, llm-router#34, mcp-router#144. mcp-router's settings,
  people and keys need an admin session there, so they stay in its own UI. agent-router's standalone host gives runs
  tools only from workers; reaching mcp-router's servers from agents is agent-router#32.
