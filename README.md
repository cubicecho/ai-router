# ai-router

One app where tasks get done. You open a **space**, give it tasks, and **workers** on your machines pick them up
and run them with the models and MCP servers the space allows. You watch each task's runs live and steer them.

**Status: rebuilding.** This is step 1 of a greenfield rewrite: the app, its database, its GraphQL API and the UI
shell. Models and tools (`/s/<space>/v1`, `/s/<space>/mcp`), tasks and the worker (`@cubicecho/ai-router-worker`)
arrive in the next steps; until then those doors answer `501`. The design is in
[`_agents/design/one-app.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/design/one-app.md).

> **No auth.** Anyone who can reach the port can use and change everything, and run commands through the servers
> you add. Run it only on a network you trust, and never expose the port to the internet.

## Install

```bash
docker compose up    # http://localhost:3000
```

That starts the app and Postgres 18, with a volume for its data. The first start applies the migrations, makes the
`default` space, and makes the key that seals secrets.

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | required (compose sets it) | A `postgres://` URL. Postgres 18 or later. |
| `AI_ROUTER_SECRET_KEY` | unset | Seals providers' API keys and servers' env and headers at rest; at least 16 characters, such as `openssl rand -hex 32`. Unset, the first start makes one and keeps it in the database, so anyone with the database can open the secrets. Changing it leaves the secrets sealed before unreadable. |
| `PORT` | `3000` | The port the app listens on. |

## Doors

| Path | What |
| --- | --- |
| `/` | The web app. |
| `/graphql` | The GraphQL API the web app uses: spaces, providers, servers, tasks, runs, machines and workers. |
| `/healthz` | `{ ok, version }`; 503 when Postgres doesn't answer. |
| `/s/<space>/v1`, `/s/<space>/mcp` | A space's OpenAI-compatible and MCP doors. Step 2. |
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
