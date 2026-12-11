# Workers

A worker is `@cubicecho/ai-router-worker` (`ai-router-worker/`): a program on a machine that dials in, says what it
serves, claims queued tasks and runs each as a child process. Its README has the full environment and Docker setup;
this page is the app's side.

## Run one

```sh
AI_ROUTER_URL=http://ai-router.lan:3000 npm run ai-router-worker
```

| Variable | Default | What |
| --- | --- | --- |
| `AI_ROUTER_URL` | required | The app's address. |
| `WORKER_NAME` | the hostname | Its name. **The same name is the same worker**: the app keeps its id. |
| `WORKER_MACHINE` | `/etc/machine-id`, else the hostname | The machine it groups under. |
| `WORKER_WORKSPACES` | any workspace | The workspace slugs it serves, comma-separated. |
| `WORKER_MAX_RUNS` | `1` | The most runs at once. |
| `WORKER_ROOT` | the current directory | Every run's working directory. |
| `WORKER_SERVERS` | none | A JSON file (`mcpServers` shape) of the worker's own MCP servers. See below. |
| `WORKER_ENABLE_CLAUDE` | on | The `claude` harness is offered when `claude` is on `PATH` and node-pty is installed; `0` keeps it off. |
| `WORKER_CLAUDE_PERMISSION_MODE` | `acceptEdits` | Claude Code's `--permission-mode`. |
| `WORKER_CLAUDE_IDLE_CLOSE_MS` | `3600000` (1 hour) | How long Claude Code is kept open after a run, for the task's next one. |
| `WORKER_CLAUDE_MAX_KEPT_SESSIONS` | `4` | The most Claude Codes kept open between runs; one more stops the one kept longest. |
| `WORKER_ENABLE_OPENCODE` | on | The `opencode` harness is offered when `opencode` is on `PATH`; `0` keeps it off. |
| `WORKER_OPENCODE_IDLE_CLOSE_MS`, `WORKER_OPENCODE_MAX_KEPT_SESSIONS` | `3600000`, `4` | The same, for opencode's attached terminals. |

**Runs reach the app the way their worker does.** A claim answers two paths, `/v1/w/<workspace>` (`/v1`, its calls
counted to the workspace) and `/mcp/w/<workspace>`, and the worker puts them under its own `AI_ROUTER_URL`. So there is
nothing to set on the app: an address that works for the worker works for its runs. A run never gets a provider key or
a server's config.

**A worker's own servers.** `WORKER_SERVERS` names a JSON file of MCP servers that belong to the worker's machine (git,
its files), in the familiar `mcpServers` shape, with `${WORKER_ROOT}` filled in
([`servers.example.json`](../../ai-router-worker/servers.example.json)). Its runs get their tools beside the
workspace's: `agent-core` dials them itself, as `<server>__<tool>`, and keeps the workspace's tool on a name clash;
`claude` and `opencode` get them in their own MCP config. The hello says only their names (`localServers`), which the
app keeps on the worker's row (`Worker.localServers`) for the Machines page. Their config never reaches the app.

## Docker, and several per machine

`Dockerfile.worker` builds the worker's image: Node 26, the worker's code and `protocol/`, the production
dependencies with `node-pty` built in a build stage, as user `node`. `--build-arg WITH_CLAUDE=1` adds Claude Code
(`@anthropic-ai/claude-code`, `CLAUDE_CODE_VERSION` to pin it) for the `claude` harness. `WORKER_ROOT` is `/work` and
`CLAUDE_CONFIG_DIR` is `/claude`: mount a volume on each.

Each release publishes the image without Claude Code as `ghcr.io/cubicecho/ai-router-worker:<version>` (and `:latest`);
use the app's version. The image with Claude Code is still built locally.

```sh
docker build -f Dockerfile.worker -t ai-router-worker .
docker run -d --init --name ai-router-worker-1 --memory 2g --cpus 2 \
  -v /etc/machine-id:/etc/machine-id:ro -v ai-router-work-1:/work \
  -e AI_ROUTER_URL=http://ai-router.lan:3000 -e WORKER_NAME=box-1 \
  ai-router-worker
```

- **One app and a worker on one machine:** `docker compose --profile worker up` starts a worker beside the app. It
  shares the app's network, so it reaches the app at `http://localhost:3000`.
- **Several workers on a machine:** `docker-compose.workers.example.yml` runs two, each with its own CPU and memory
  limits, name and `/work` volume, and the host's machine id so the app groups them. The second is built with Claude
  Code and mounts a signed-in Claude config folder.
- `--init` (compose's `init: true`) puts tini in front, which reaps the runs' children; the worker still gets
  SIGTERM and finishes its runs.

Use `WORKER_WORKSPACES`, a workspace's listed workers, or a runner tied to a worker or machine, to say which worker runs what.

## The doors

Under `/workers`, as [`worker-protocol.md`](../design/worker-protocol.md) describes; no auth.

| Door | Answers |
| --- | --- |
| `POST /workers/hello` | `{ workerId }`. Upserts the machine and the worker by name. Ends any open run of the worker not in `runs`. |
| `GET /workers/:workerId/channel` | SSE: `data: <ChannelMessage JSON>` per message, `: ping` every 15 s. 404 before a hello. The worker is online while it is open. |
| `POST /workers/:workerId/claim` | 200 with an `Assignment`, or 204. A task queued again is kept for the worker that last ran it for a short grace ([tasks.md](tasks.md)). |
| `POST /workers/runs/:runId/events` | 204. Numbers and stores the events (`kind` is agent-core's), and publishes them. |
| `POST /workers/runs/:runId/finish` | 204. Appends the run's messages and sets the task. |
| `POST /workers/runs/:runId/terminal` | 204. Raw bytes, kept in the run's 256 KiB buffer and relayed to whoever is attached ([attach.md](attach.md)); not stored in Postgres. |
| `POST /workers/runs/:runId/terminal/closed` | 204. The run's Claude Code exited: its Attach streams end and `Run.terminalOpen` turns false. 404 for a run the app doesn't have. |

`events` and `finish` answer 404 when the run is not open (finished, or ended because its worker went away): the
worker stops sending for it. `terminal` and `terminal/closed` answer 404 only for a run the app doesn't have, since
Claude Code stays open and keeps printing after its run ended. A body may be up to 20 MB.

## Claude Code between runs

A worker keeps a `claude` run's Claude Code open after the run, so the task's next run goes into the same session
([attach.md](attach.md)). Those kept sessions don't count against `WORKER_MAX_RUNS` or the app's
`maxConcurrentRuns`: they are idle, and `WORKER_CLAUDE_MAX_KEPT_SESSIONS` bounds them instead. Closing or stopping
the task sends its worker `release`; an offline worker is sent nothing, and stops the session once it has waited
`WORKER_CLAUDE_IDLE_CLOSE_MS`.

## When a worker goes away

The channel closing starts a 30 s grace. A worker that dials in again in time keeps its runs; otherwise each of its
running runs fails, "its worker went away", and its task is requeued once, then failed. The registry of open
channels is in memory: one app process.
