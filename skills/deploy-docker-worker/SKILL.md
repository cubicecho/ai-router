---
name: deploy-docker-worker
description: Deploy ai-router workers (the agent-core harness) as Docker containers on one or more hosts, so they dial back in to an ai-router app and run its tasks. Use when someone asks to deploy, add, set up, update or remove an ai-router worker, an agent-core worker or an "agent worker" on a machine or a list of machines ("deploy a worker to system1.local, system2.local"), through Portainer, Dockhand, or Docker over SSH.
---

# Deploy ai-router workers with Docker

A worker is a program that dials in to an ai-router app, claims its queued tasks and runs them. It needs nothing from
the app but its address: there are no tokens to hand out and no registration step. A worker that reaches the app shows
up on its Machines page by itself. So deploying one is: find the app's address and version, pick how to reach each
host's Docker, send it [`worker-stack.yml`](worker-stack.yml) with its env, and check that each worker came online.

The image is `ghcr.io/cubicecho/ai-router-worker:<version>`, published with every release of the app. It has the
`agent-core` harness only. The `claude` harness needs a person to sign in to Claude Code inside the container once,
which an agent can't do for them: point them at `docker-compose.workers.example.yml` in the repository for that.

## What you're given, and what you settle first

The request names hosts, such as `system1.local, system2.local, system3.local`. Before touching any of them, settle
these and **show the plan to the person** (one line per host: host, path, stack name, worker names, env) and wait for
their go-ahead. Starting containers on someone's machines is theirs to approve.

1. **The app's address, `AI_ROUTER_URL`.** Take it from the ai-router MCP server the agent is connected to: its URL is
   `<app>/mcp` or `<app>/mcp/w/<workspace>`, and the app is the part before `/mcp`. If no ai-router server is
   configured, ask. Then check it:
   - `GET <app>/healthz` answers with the app's `version`: that is the stack's `AI_ROUTER_VERSION`, so the worker is
     the same release as the app. If that tag isn't on GHCR, the app predates the worker image: ask the person to
     upgrade the app first.
   - **The address must be one the hosts can reach.** `localhost`, `127.0.0.1` or a Docker-internal name works only
     for a worker on the app's own host. Ask for the LAN name or IP instead. The worker's runs call models and tools
     under the same address, so nothing else needs setting on the app.
2. **How many workers per host, and their names.** Default: one per host, named `<short host>-1` (`system1-1`). A
   worker's name is its identity on the app, so the same name redeployed is the same worker. Never give two
   containers the same name.
3. **Which workspaces they serve** (`WORKER_WORKSPACES`, comma-separated slugs). Default: empty, any workspace.
4. **Limits.** `WORKER_MAX_RUNS` (default 1), `WORKER_CPUS` (2), `WORKER_MEM_LIMIT` (2g).

## Pick a path per host

Use the first one that is available and ask when none is. Hosts in one request may take different paths.

| Path | When | Needs |
| --- | --- | --- |
| Portainer or Dockhand | the person runs one and the host is one of its environments | its URL and an API key or token |
| Docker over SSH | the agent can `ssh` to the host and its user may use Docker | `docker` locally, SSH access |

**Secrets stay out of files and output.** Read API keys from the environment, or ask the person to export them
(`! export PORTAINER_API_KEY=...`). Never write one into the stack, a file in the repository, or your reply.

The stack is named `ai-router-worker` on a host with one worker, and `ai-router-worker-<n>` for the `n`th worker when
a host gets several. Each stack has its own `work` volume.

### Portainer or Dockhand

Both manage compose stacks per environment (one Docker host each). Through the instance's API, read from its own API
docs:

1. Find the environment for the host by its name or address. More than one match, or none: ask which.
2. Look for a stack with this name in that environment.
3. Missing: create it from `worker-stack.yml` as the compose content, with the env as the stack's variables.
   There: update it in place with the new content and env, so the worker keeps its volume and name.

### Docker over SSH

```sh
AI_ROUTER_URL=... AI_ROUTER_VERSION=... WORKER_NAME=... \
  DOCKER_HOST=ssh://<user>@<host> docker compose -p <stack> -f skills/deploy-docker-worker/worker-stack.yml up -d
```

with the env in the same command, not in an `.env` file left behind. Running it again with a new version or env
updates the worker in place. `docker compose -p <stack> down` removes it; add `-v` only if the person wants its `work`
volume gone too.

## Check that each worker came online

Each worker says hello as soon as it starts. Ask the app, at `POST <app>/graphql`:

```graphql
query { workers(where: { name: { inArray: ["system1-1", "system2-1"] } }) { name online harnesses lastSeenAt machine { name } } }
```

Give each a minute to pull and start, then:

- **Online:** report the host, the worker's name and its harnesses.
- **Missing:** read the container's logs (through Portainer or Dockhand, or
  `DOCKER_HOST=ssh://<host> docker compose -p <stack> logs worker`). The usual causes: the host can't reach
  `AI_ROUTER_URL`, the host can't pull from `ghcr.io`, or a `WORKER_*` value the worker rejected at start, which its
  log names.

End with one line per host: deployed and online, deployed but not online (with the cause), or not deployed (and why).

## Removing a worker

Remove its stack the same way it was made. The app keeps the worker's row, offline, so its past runs keep their
history. Confirm with the person before removing anything, and name each host and stack.
