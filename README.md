# ai-router

One router and remote agent provider. It serves every provider's models on `/v1` and a **workspace**'s MCP tools on
`/mcp/w/<workspace>`, and offers each workspace's **agents** (its tools with one of its runners) to apps and agents
on root `/mcp`. An agent's loop runs on a **worker** on one of your machines; the caller follows its task to the answer.

**Status: rebuilding.** A greenfield rewrite: the app, its GraphQL API, `/v1`, `/mcp/w/<workspace>`, root `/mcp`, the worker (`@cubicecho/ai-router-worker`) and Attach are in. The
design is in
[`_agents/design/one-app.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/design/one-app.md).

> **No auth.** Anyone who can reach the port can use and change everything, and run commands through the servers
> you add. Run it only on a network you trust, and never expose the port to the internet.

## Install

```bash
docker compose up    # http://localhost:3000
```

That starts the app and Postgres 18, with a volume for its data. The first start applies the migrations, makes the
`default` workspace, and makes the key that seals secrets.

Tasks run on **workers**. To run one on the same machine, beside the app:

```bash
docker compose --profile worker up    # the app, Postgres, and a worker
```

For workers on other machines, run `ghcr.io/cubicecho/ai-router-worker` (the `agent-core` harness), or have an agent do
it with the [`deploy-docker-worker`](https://github.com/cubicecho/ai-router/blob/main/skills/deploy-docker-worker/SKILL.md)
skill. For several per machine or the `claude` harness (Claude Code), build `Dockerfile.worker` and start from
[`docker-compose.workers.example.yml`](https://github.com/cubicecho/ai-router/blob/main/docker-compose.workers.example.yml).
A worker's runs reach the app at the same address the worker does, its `AI_ROUTER_URL`. See
[`_agents/docs/workers.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/workers.md).

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | required (compose sets it) | A `postgres://` URL. Postgres 18 or later. |
| `AI_ROUTER_SECRET_KEY` | unset | Seals providers' API keys and headers, and servers' env and headers, at rest; at least 16 characters, such as `openssl rand -hex 32`. Unset, the first start makes one and keeps it in the database, so anyone with the database can open the secrets. Changing it leaves the secrets sealed before unreadable. |
| `PORT` | `3000` | The port the app listens on. |

## Parts

The app has three parts, each switched on and off in Settings → General, with no restart. All are on in a new
install.

| Part | Doors | Needs |
| --- | --- | --- |
| **Models** | `/v1`, `/v1/w/<workspace>` | — |
| **Tools** | `/mcp/w/<workspace>` | — |
| **Agents** | root `/mcp`, `/workers/*`, `/runs/*` | models and tools: each run reaches both through them |

A part that is off answers 404 on its doors, and the web app hides its settings; at least one part stays on, and
agents can't be turned off while runs are open. Workspaces are shown while tools or agents is on. To run only the
model router and the MCP router, turn agents off.

## Doors

| Path | What |
| --- | --- |
| `/` | The web app. |
| `/graphql` | The GraphQL API the web app uses: workspaces, providers, pools, servers, runners, machines and workers; tasks and runs read-only. |
| `/admin/mcp` | MCP: the management API as tools, for an agent to set the app up: workspaces, servers, providers and runners; machines, workers, tasks, runs and usage read-only. Secrets can be written, never read. See [`_agents/docs/admin-mcp.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/admin-mcp.md). |
| `/healthz` | `{ ok, version }`; 503 when Postgres doesn't answer. |
| `/v1` | OpenAI-compatible: every provider's models as `<provider>/<model>`, and every pool (one name spread over several providers' models, least busy, round robin or random, sticky per session) by its name, on `/models` and any JSON `POST` that names one (chat completions, embeddings, responses). See [`_agents/docs/models.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/models.md). |
| `/v1/w/<workspace>` | `/v1` again, its calls counted to the workspace. Runs reach models here. |
| `/mcp/w/<workspace>` | MCP: a workspace's servers' tools, prompts and resources, with `agents__list_agents` and `agents__run_agent` once it switches the built-in `agents` server on. See [`_agents/docs/tools.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/tools.md). |
| `/mcp` | MCP: the agents (`<workspace>/<runner>`) as `list_agents` and `run_agent`, each call a task run on a worker, with MCP's Tasks extension for clients that declare it. See [`_agents/docs/mcp.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/mcp.md). |
| `/workers/*` | Where workers dial in. |
| `/runs/:runId/*` | Attach: a `claude` or `opencode` run's terminal, live, and the keys typed into it. See [`_agents/docs/attach.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/attach.md). |

## Development

```bash
npm install
npm run db:up    # Postgres 18 on 127.0.0.1:5442
cp .env.example .env
npm run dev      # the server on :3001, Vite on :3000
```

`npm run check && npm test` before every commit. More in
[`AGENTS.md`](https://github.com/cubicecho/ai-router/blob/main/AGENTS.md).

## Licence

MIT
