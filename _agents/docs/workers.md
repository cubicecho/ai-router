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
| `WORKER_SPACES` | any space | The space slugs it serves, comma-separated. |
| `WORKER_MAX_RUNS` | `1` | The most runs at once. |
| `WORKER_ROOT` | the current directory | Every run's working directory. |
| `WORKER_ENABLE_CLAUDE` | off | `1` offers the `claude` harness when `claude` is on `PATH`. |

**On the app,** set `AI_ROUTER_PUBLIC_URL` to the address workers reach it at (default `http://localhost:<PORT>`).
Each run gets `<AI_ROUTER_PUBLIC_URL>/s/<space>/v1` and `/mcp`, and calls models and tools there; it never gets a
provider key or a server's config.

## Docker, and several per machine

One container per worker, each with its own limits, `WORKER_NAME` and `WORKER_ROOT`, and the host's machine id
mounted so the app groups them:

```sh
docker run -d --name ai-router-worker-1 --memory 2g --cpus 2 \
  -v /etc/machine-id:/etc/machine-id:ro -v "$PWD/work-1:/work" \
  -e AI_ROUTER_URL=http://ai-router.lan:3000 -e WORKER_NAME=box-1 -e WORKER_ROOT=/work \
  <image> npm run ai-router-worker
```

Use `WORKER_SPACES`, a space's listed workers, or a runner tied to a worker or machine, to say which worker runs what.

## The doors

Under `/workers`, as [`worker-protocol.md`](../design/worker-protocol.md) describes; no auth.

| Door | Answers |
| --- | --- |
| `POST /workers/hello` | `{ workerId }`. Upserts the machine and the worker by name. Ends any open run of the worker not in `runs`. |
| `GET /workers/:workerId/channel` | SSE: `data: <ChannelMessage JSON>` per message, `: ping` every 15 s. 404 before a hello. The worker is online while it is open. |
| `POST /workers/:workerId/claim` | 200 with an `Assignment`, or 204. |
| `POST /workers/runs/:runId/events` | 204. Numbers and stores the events (`kind` is agent-core's), and publishes them. |
| `POST /workers/runs/:runId/finish` | 204. Appends the run's messages and sets the task. |
| `POST /workers/runs/:runId/terminal` | 204. Raw bytes, kept in the run's 256 KiB buffer and relayed to whoever is attached ([attach.md](attach.md)); not stored in Postgres. |

`events` and `finish` answer 404 when the run is not open (finished, or ended because its worker went away): the
worker stops sending for it. `terminal` answers 404 only for a run the app doesn't have, since a `needs_you` Claude
Code keeps printing after its run ended. A body may be up to 20 MB.

## When a worker goes away

The channel closing starts a 30 s grace. A worker that dials in again in time keeps its runs; otherwise each of its
running runs fails, "its worker went away", and its task is requeued once, then failed. The registry of open
channels is in memory: one app process.
