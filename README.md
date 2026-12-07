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
| mcp-router | `MCP_ROUTER_URL` | `MCP_ROUTER_API_KEY`: an API key an mcp-router admin made with **can manage** |

A service left unset shows a page saying how to set it up, and the rest work. The **Overview** page says which
services answer.

People sign in through an OpenID Connect provider (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
`SESSION_SECRET`). Whoever the provider lets in may use the UI, and acts with every service's credential. On a
private network, `SECURE_LOCAL_NET=1` lets anyone in without signing in. `.env.example` explains every setting.

What each credential can't reach stays in that service's own UI. For mcp-router, that is its settings, people and
API keys.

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
