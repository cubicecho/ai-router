# ai-router

One app where tasks get done. You open a **workspace**, give it tasks, and **workers** on your machines pick them up
and run them with the models and MCP servers the workspace allows. You watch each task's runs live and steer them.

**Status: rebuilding.** A greenfield rewrite: the app, its GraphQL API, models and tools (`/s/<workspace>/v1`,
`/s/<workspace>/mcp`), tasks, the worker (`@cubicecho/ai-router-worker`) and Attach are in; the UI is being built. The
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

For workers on other machines, several per machine, or the `claude` harness (Claude Code), build
`Dockerfile.worker` and start from
[`docker-compose.workers.example.yml`](https://github.com/cubicecho/ai-router/blob/main/docker-compose.workers.example.yml);
set the app's `AI_ROUTER_PUBLIC_URL` to an address they reach it at. See
[`_agents/docs/workers.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/docs/workers.md).

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | required (compose sets it) | A `postgres://` URL. Postgres 18 or later. |
| `AI_ROUTER_SECRET_KEY` | unset | Seals providers' API keys and servers' env and headers at rest; at least 16 characters, such as `openssl rand -hex 32`. Unset, the first start makes one and keeps it in the database, so anyone with the database can open the secrets. Changing it leaves the secrets sealed before unreadable. |
| `PORT` | `3000` | The port the app listens on. |
| `AI_ROUTER_PUBLIC_URL` | `http://localhost:<PORT>` | The app as workers reach it. Each run calls its workspace's `/v1` and `/mcp` under it. |

## Doors

| Path | What |
| --- | --- |
| `/` | The web app. |
| `/graphql` | The GraphQL API the web app uses: workspaces, providers, servers, tasks, runs, machines and workers. |
| `/healthz` | `{ ok, version }`; 503 when Postgres doesn't answer. |
| `/s/<workspace>/v1`, `/s/<workspace>/mcp` | A workspace's OpenAI-compatible and MCP doors. Step 2. |
| `/workers/*` | Where workers dial in. |
| `/runs/:runId/*` | Attach: a `claude` run's terminal, live, and the keys typed into it. |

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
