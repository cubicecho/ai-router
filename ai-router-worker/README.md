# @cubicecho/ai-router-worker

The program that runs ai-router's tasks on your machines. It dials in to the app, says which workspaces and harnesses it
serves, claims queued tasks while it has room, and runs each one as a child process, so a crash or a cancel ends only
that run. It reports each run's events as they happen and how the run ended.

A run never holds a provider key or an MCP server's config from the app. It calls models at the app's `/v1` and tools
at the workspace's own `/mcp/w/<workspace>`, so models and tools are set up once, on the app. A worker may also have
[MCP servers of its own](#its-own-mcp-servers), such as git or the files on its machine, which never leave it.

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
| `WORKER_WORKSPACES` | any workspace | The workspace slugs it serves, comma-separated. |
| `WORKER_MAX_RUNS` | `1` | The most runs at once. |
| `WORKER_ROOT` | the current directory | The working directory of every run. |
| `WORKER_SERVERS` | none | A JSON file of the worker's [own MCP servers](#its-own-mcp-servers), offered to its runs beside the workspace's. |
| `WORKER_ENABLE_CLAUDE` | on | `0` stops the worker offering the `claude` harness. It is offered only when `claude` is on `PATH` and `node-pty` is installed. |
| `WORKER_CLAUDE_PERMISSION_MODE` | `acceptEdits` | Claude Code's `--permission-mode` for `claude` runs: `acceptEdits`, `manual` (or `default`), `plan`, `auto`, `dontAsk` or `bypassPermissions`. |
| `WORKER_CLAUDE_IDLE_CLOSE_MS` | `3600000` (1 hour) | How long Claude Code is kept open after a run for the task's next one, in milliseconds. Keys from an attached person start the wait again. |
| `WORKER_CLAUDE_MAX_KEPT_SESSIONS` | `4` | The most Claude Codes kept open between runs. One more stops the one kept longest. |
| `WORKER_ENABLE_OPENCODE` | on | `0` stops the worker offering the `opencode` harness. It is offered only when `opencode` (2.x) is on `PATH`. |
| `WORKER_OPENCODE_IDLE_CLOSE_MS` | `3600000` (1 hour) | How long opencode's attached terminal is kept open after a run for the task's next one, in milliseconds. Keys from an attached person start the wait again. |
| `WORKER_OPENCODE_MAX_KEPT_SESSIONS` | `4` | The most opencode terminals kept open between runs. One more closes the one kept longest. |

The `agent-core` harness is always offered, with any model the workspace offers. The `claude` harness is offered with
the models `sonnet`, `opus` and `haiku`, passed to Claude Code as `--model`. The `opencode` harness, a spike, is offered
with any model, like `agent-core`.

## Its own MCP servers

Some tools belong to a machine, not to a workspace: git on the checkout the runs work in, or the files under
`WORKER_ROOT`. Name a JSON file in `WORKER_SERVERS`, in the `mcpServers` shape Claude Code, Claude Desktop and most
server READMEs use: a command server with `command`, `args` and `env`, or an HTTP one with `url` and `headers`.
[`servers.example.json`](servers.example.json) has git, the filesystem, and a disabled HTTP server:

```sh
WORKER_SERVERS=./servers.json WORKER_ROOT=/srv/work AI_ROUTER_URL=http://ai-router.lan:3000 npm run ai-router-worker
```

- **`${WORKER_ROOT}`** in the file is replaced with the worker's root. No other variable is: write a token into the
  file itself, and keep the file to yourself.
- **`"disabled": true`** leaves a server out.
- **The names `ai-router` and `workspace` are taken** by the workspace's own server in the `claude` and `opencode`
  harnesses. A file that uses one, can't be read, or holds a server that can't be run stops the worker at start, with
  what to fix.
- **Only the names leave the worker.** Its hello says them, so the Machines page lists them; the commands, URLs, env
  and headers stay on the machine.

**In each harness:**

- **`agent-core`:** the run's child starts the servers with agent-mcp-pool and offers their tools beside the
  workspace's, named `<server>__<tool>` as the workspace's are. A command server gets a short base environment
  (`PATH`, `HOME` and the like) under its own `env`, nothing else of the worker's. A server that fails to connect is
  left out with a warning, and the run goes on. **When a local tool has the name of a workspace tool, the workspace's
  wins** and the local one is left out with a warning, so a workspace's tool means the same on every worker.
- **`claude`:** each server goes in `--mcp-config` beside the workspace's door, and its tools are allowed
  (`--allowedTools mcp__<server>`). Claude Code starts a command server itself, with its own environment under the
  server's `env`. The run's timeline names their tools `<server>__<tool>`, as `agent-core` does.
- **`opencode`:** each server goes in the task's `opencode.jsonc` (`local` or `remote`), and the server's config allows
  its tools (`<server>_*`). opencode starts a command server itself, and names its tools `<server>_<tool>`.

There, each server is an MCP server of its own beside the workspace's, so their tools can't clash.

## The `claude` harness

A `claude` run is Claude Code in its own terminal UI, on your Claude plan, driven by the worker in a pseudo-terminal
(`node-pty`). You can watch that terminal live and type into it from the task's **Attach**.

**What the machine needs:**

- Claude Code installed, on `PATH` as `claude`, and **signed in** as the user the worker runs as. Run `claude` once
  by hand first: a first run's theme picker and sign-in can't be answered by the worker.
- `node-pty`, which `npm install` builds: it needs Python 3, `make` and a C++ compiler on Linux. If it fails to build,
  the install still succeeds and the worker doesn't offer `claude`.

**Whose plan it is.** A `claude` run spends the plan of whoever signed Claude Code in on that machine. Use it only for
your own app, in workspaces only you use: don't let other people's tasks run on your subscription. Check Anthropic's
current terms for Claude Code before you rely on this.

**Working folders.** Each task gets its own folder, `<WORKER_ROOT>/tasks/<taskId>`, made on its first run and reused
by every later one, so Claude Code finds its session there again. Claude Code asks whether to trust a folder it hasn't
seen; the worker answers yes for these folders, since it made them. Nothing cleans them up yet.

**How a run goes:**

1. The worker starts `claude` in the task's folder, in a 120×40 terminal, with `--session-id <new uuid>` (or
   `--resume <session>` when the task's last run returned one), `--model`, the workspace's tools as its only MCP server
   (`--mcp-config` with the workspace's `/mcp` over HTTP, and `--strict-mcp-config`), the task's system prompt
   (`--append-system-prompt`), and `--settings` with hooks for SessionStart, UserPromptSubmit, PreToolUse,
   PostToolUse, Notification and Stop.
2. Each hook runs `harness/claude-hook.ts`, which posts the hook's input to a server the worker opens for that
   Claude Code on `127.0.0.1`, at a random path it passes in `AI_ROUTER_HOOK_URL`.
3. **Ready:** when SessionStart arrives and the terminal has then been quiet for a moment, the task's newest message
   is pasted in (a bracketed paste) and Enter is pressed. If SessionStart doesn't come within 30 s, the worker pastes
   once the terminal is quiet anyway. If UserPromptSubmit doesn't follow, it presses Enter once more.
4. **While it works,** the worker reads Claude Code's transcript (the hooks name it) after each tool hook and every
   half second, and reports its text, thinking, tool calls and results as the run's events.
5. **Stop** ends the run `idle`, with Claude's answer, its token use, and the Claude session id.
6. **A permission prompt or a question** (a permission_prompt or elicitation Notification, or the AskUserQuestion
   tool) ends the run `needs_you`, with what Claude Code asked as the last message.
7. **Either way, Claude Code is kept open.** A person can attach and look or answer in the terminal, and the task's
   next run takes that terminal over: its message is pasted into the same session, with no new process.

**When a kept Claude Code is stopped:**

- the app sends `release`, because the task was closed or stopped;
- it has waited `WORKER_CLAUDE_IDLE_CLOSE_MS` (1 hour) with no run in it;
- more than `WORKER_CLAUDE_MAX_KEPT_SESSIONS` (4) are kept: the one kept longest is stopped;
- the worker stops.

Each time Claude Code exits, for any reason, the worker tells the app (`POST /workers/runs/:runId/terminal/closed`),
so the task's Attach goes away. The task's next run then starts Claude Code again with `--resume <session>`. Kept
Claude Codes are idle: they don't count against `WORKER_MAX_RUNS`, so a worker with one run slot still takes new
tasks while it keeps others open.

**Permissions.** By default Claude Code runs with `--permission-mode acceptEdits` and every tool of the workspace
allowed (`--allowedTools mcp__ai-router`): edits in the task's folder and the workspace's tools go ahead, and anything
else (a shell command, say) asks, which ends the run `needs_you`. Your own Claude Code settings still apply, so tools
you have allowed there are allowed here too. Set `WORKER_CLAUDE_PERMISSION_MODE` for another mode;
`bypassPermissions` never asks, so give it only a worker in a container you can throw away.

**Steering and Attach.** Text sent to a running `claude` task is pasted into the terminal and Enter is pressed, the
same as the first message. The terminal's raw output goes to the app (`POST /workers/runs/:runId/terminal`), in
batches of up to 16 KB every 50 ms, and the app relays it to whoever is attached. Their keystrokes come back on the
channel as `keys` and their window size as `resize`. Both reach the terminal while the run lasts, and for as long as
Claude Code is kept open after it. Cancelling a run kills Claude Code.

**A task's runs stay on one worker.** Claude Code keeps its sessions under the signed-in user's `~/.claude`, so a
resumed run only works on the machine, and the `WORKER_ROOT`, that ran the task before. The app hands a `claude`
task's next run only to the worker that ran its last one, while that worker is online. When it is offline, another
worker takes the task with no session, and replays the conversation so far into a new one.

## The `opencode` harness (spike)

An `opencode` run is opencode's agent, calling models through the app's `/v1` and the workspace's tools through its MCP
door, with every opencode tool of its own denied but the question tool, and the run's system prompt in place of
opencode's (a small opencode plugin in `harness/opencode-plugin/` makes it the whole system prompt). The worker starts one `opencode serve` on 127.0.0.1, behind a
password made at each start, at its first `opencode` run, and stops it when it stops. The server keeps its config,
sessions and caches in `WORKER_ROOT/.opencode`, never in your own opencode folders. Each task gets the folder
`tasks/<task id>` with an `opencode.jsonc` naming the router and the workspace's door, and its session resumes there on
the task's next run, which the app sends back to this worker while it is online. Someone who attaches to a running
`opencode` run gets opencode's own terminal UI on the run's session. Like Claude Code, it is kept open after the run
for the task's next one, and closed when the task is released, after `WORKER_OPENCODE_IDLE_CLOSE_MS`, or when more
than `WORKER_OPENCODE_MAX_KEPT_SESSIONS` are kept. How it maps onto
opencode's API is in [`_agents/design/opencode-harness.md`](../_agents/design/opencode-harness.md).

## In Docker

Build the image from an ai-router checkout with
[`Dockerfile.worker`](https://github.com/cubicecho/ai-router/blob/main/Dockerfile.worker). Give each worker its own
container with its own limits, and mount the host's `/etc/machine-id` read-only so the app groups the containers
under their machine:

```sh
docker build -f Dockerfile.worker -t ai-router-worker .
docker run -d --init --name ai-router-worker-1 \
  --memory 2g --cpus 2 --pids-limit 512 \
  -v /etc/machine-id:/etc/machine-id:ro \
  -v ai-router-work-1:/work \
  -e AI_ROUTER_URL=http://ai-router.lan:3000 \
  -e WORKER_NAME=box-1 \
  -e WORKER_WORKSPACES=default \
  ai-router-worker
```

The image sets `WORKER_ROOT=/work`. `--init` reaps the runs' children. Stop it with `docker stop`, which sends SIGTERM
and gives it ten seconds to report its runs.
[`docker-compose.workers.example.yml`](https://github.com/cubicecho/ai-router/blob/main/docker-compose.workers.example.yml)
runs two workers on one machine this way.

**For the `claude` harness in Docker,** build the image with Claude Code in it (`--build-arg WITH_CLAUDE=1`, and
`--build-arg CLAUDE_CODE_VERSION=<version>` to pin it) and mount a Claude config folder that is signed in, so the
container uses your sign-in and keeps its sessions between restarts. The image sets `CLAUDE_CONFIG_DIR=/claude`:

```sh
  -v "$HOME/.claude-worker:/claude" \
```

The folder must be writable by the container's user (uid 1000). Sign in once with it:
`docker run --rm -it -v "$HOME/.claude-worker:/claude" ai-router-worker:claude claude`. Keep `WORKER_ROOT` on a volume too,
since `--resume` needs the task's folder as well as its session.

## Several workers on one machine

Start one worker per container or process, each with its own `WORKER_NAME`, limits and `WORKER_ROOT`. They share the
machine id, so the app shows them under one machine. Use `WORKER_WORKSPACES` to keep a worker for some workspaces only, and
`WORKER_MAX_RUNS` to let one worker run several tasks at once in the same limits.
