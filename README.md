# ai-router

One UI for the agents, models and tools a network's apps use, over three services deployed separately:

| Area | Service | What you manage there |
| --- | --- | --- |
| **Agents** | [agent-router](https://github.com/cubicecho/agent-router) | agents and their revisions, runs and their events, workspaces and their keys, workers, providers |
| **Models** | [llm-router](https://github.com/cubicecho/llm-router) | model servers, pools that spread one model over several, workspaces, usage |
| **Tools** | [mcp-router](https://github.com/cubicecho/mcp-router) | MCP servers from registries, npm, PyPI or by hand, and the workspaces that group them |

ai-router keeps no data. A small server in front of the UI holds each service's credential and forwards only the
UI's own GraphQL operations, checked against each service's committed schema. Your browser talks to that server
alone, and never sees a service's address or key.

**Status: rewritten as a UI.** Up to 0.29, ai-router was the services themselves. Apps that called its `/v1` and `/mcp`
now call agent-router.

## Quick start

```bash
cp .env.example .env    # point it at the three services, and pick a way to sign in
docker compose up       # http://localhost:3000
```

Each service needs a URL and, where it has auth, a credential:

| Service | URL | Credential |
| --- | --- | --- |
| agent-router | `AGENT_ROUTER_URL` | `AGENT_ROUTER_ADMIN_TOKEN`: the token agent-router was started with |
| llm-router | `LLM_ROUTER_URL` | none yet (llm-router 2.x has no auth) |
| mcp-router | `MCP_ROUTER_URL` | `MCP_ROUTER_API_KEY`: the key mcp-router was started with (6.1+), or an API key an mcp-router admin made with **can manage** |

A service left unset shows a page saying how to set it up, and the rest work. The **Overview** page says which
services answer.

People sign in through an OpenID Connect provider (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
`SESSION_SECRET`). Whoever the provider lets in may use the UI, and acts with every service's credential. On a
private network, `SECURE_LOCAL_NET=1` lets anyone in without signing in. `.env.example` explains every setting.

What each credential can't reach stays in that service's own UI. For mcp-router, that is its settings, people and
API keys.

## The whole stack on one host

`docker-compose.stack.yml` runs the UI, the three services (their published images) and one Postgres that holds a
database for each service:

```bash
cat > .env <<EOF
AGENT_ROUTER_ADMIN_TOKEN=$(openssl rand -hex 32)
AGENT_ROUTER_SECRET_KEY=$(openssl rand -hex 32)
MCP_ROUTER_API_KEY=$(openssl rand -hex 32)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
SETUP_CODE=$(openssl rand -hex 16)
SECURE_LOCAL_NET=true
EOF
docker compose -f docker-compose.stack.yml up -d --wait   # UI on :3000, agent-router on :3100, mcp-router on :3300, Symphony on :3400
```

Sign-in works as above. llm-router stays inside the stack, because it has no auth. Nothing is set up by hand:
mcp-router makes `MCP_ROUTER_API_KEY` a key that manages its servers and workspaces, and the UI sends the same one.
`SETUP_CODE` is only for signing in to mcp-router's own UI (`http://localhost:3300`), for its settings, people and
keys. On another host, set `APP_URL` and `MCP_ROUTER_PUBLIC_URL`
to the addresses a browser uses. To try unreleased images, set `AGENT_ROUTER_IMAGE`, `LLM_ROUTER_IMAGE` or
`MCP_ROUTER_IMAGE`.

[Symphony](https://github.com/cubicecho/symphony) runs beside them on `:3400`. On every `up`, `symphony-setup` adds the
three services to it as upstreams and installs the
[ai-workspace package](https://github.com/cubicecho/symphony/tree/main/examples/ai-workspace): one Workspace stored in
all three under one id, with a page to list, create and edit them. Symphony's upstreams reference the services'
credentials from its environment, so they never reach its database. **It has no sign-in yet**: anyone who can open
`:3400` can use the three services through it, so publish it only on a network you trust (`SYMPHONY_PORT`). Its
database is made by `databases`, which on every `up` creates any service's database that is missing, so it also
works on a stack whose Postgres started before Symphony was added.

## Development

```bash
npm install
cp .env.example .env    # SECURE_LOCAL_NET=1 and at least one service URL
npm run dev             # UI on http://localhost:3000, its server on :3001
npm run check && npm test
```

When a service's schema changes, refresh this repo's copy and commit it:

```bash
AGENT_ROUTER_URL=http://localhost:3100 npm run schemas:pull
npm run codegen         # then fix what no longer type-checks
```

How it is put together, and what not to break, is in [AGENTS.md](AGENTS.md) and
[`_agents/domain-model.md`](_agents/domain-model.md).

## Licence

MIT
