# @cubicecho/ai-router-worker

The program that runs ai-router's tasks on your machines. It dials in to the app, says which spaces and harnesses it
serves, claims queued tasks while it has room, and runs each one as a child process, so a crash or a cancel ends only
that run. It reports each run's events as they happen and how the run ended.

A run never holds a provider key or an MCP server's config. It calls models at the space's own `/s/<space>/v1` and
tools at the space's own `/s/<space>/mcp`, so models and tools are set up once, on the app.

There is no auth yet: run workers only on a network you trust. The protocol it speaks is
[`protocol/worker.ts`](https://github.com/cubicecho/ai-router/blob/main/protocol/worker.ts), described in
[`worker-protocol.md`](https://github.com/cubicecho/ai-router/blob/main/_agents/design/worker-protocol.md).

## Run it

From an ai-router checkout, on Node 22 or later:

```sh
AI_ROUTER_URL=http://ai-router.lan:3000 npm run ai-router-worker
```

It stops cleanly on SIGTERM or SIGINT: it kills its runs' children and finishes each run as failed, "worker stopped".

## Environment

| Variable | Default | What |
| --- | --- | --- |
| `AI_ROUTER_URL` | required | The app's address. |
| `WORKER_NAME` | the hostname | The worker's name, as the Machines page shows it. |
| `WORKER_MACHINE` | `/etc/machine-id`, else the hostname | The machine it runs on. Workers that say the same machine are grouped under it. |
| `WORKER_SPACES` | any space | The space slugs it serves, comma-separated. |
| `WORKER_MAX_RUNS` | `1` | The most runs at once. |
| `WORKER_ROOT` | the current directory | The working directory of every run. |
| `WORKER_ENABLE_CLAUDE` | off | `1` offers the `claude` harness when a `claude` executable is on `PATH`. It is not run yet: such a run fails. |

The `agent-core` harness is always offered, with any model the space offers.

## In Docker

Give each worker its own container with its own limits, and mount the host's `/etc/machine-id` read-only so the
app groups the containers under their machine:

```sh
docker run -d --name ai-router-worker-1 \
  --memory 2g --cpus 2 --pids-limit 512 \
  -v /etc/machine-id:/etc/machine-id:ro \
  -v "$PWD/work:/work" \
  -e AI_ROUTER_URL=http://ai-router.lan:3000 \
  -e WORKER_NAME=box-1 \
  -e WORKER_ROOT=/work \
  -e WORKER_SPACES=default \
  <image> npm run ai-router-worker
```

Stop it with `docker stop`, which sends SIGTERM and gives it ten seconds to report its runs.

## Several workers on one machine

Start one worker per container or process, each with its own `WORKER_NAME`, limits and `WORKER_ROOT`. They share the
machine id, so the app shows them under one machine. Use `WORKER_SPACES` to keep a worker for some spaces only, and
`WORKER_MAX_RUNS` to let one worker run several tasks at once in the same limits.
