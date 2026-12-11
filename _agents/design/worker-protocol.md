# Worker protocol (MVP)

How a worker and the app talk. Both sides import the types from one file, `protocol/worker.ts` (zod schemas plus their
inferred types). The worker imports nothing else from the app. There is no auth in the MVP.

## The worker is a client of the app's own doors

A run never gets provider keys or MCP server configs. Its claim answer carries two paths on the app, which the worker
puts under the address it reaches the app at (`AI_ROUTER_URL`), so the app never has to know its own address. The
harnesses get the resulting URLs as `modelsUrl` and `mcpUrl`:

- **`modelsPath`** is `/v1/w/<workspace>`: `/v1` served again under the workspace, so its calls are counted to it.
  The `agent-core` and `opencode` harnesses call models here, the same way any app would, each as `<provider>/<model>`.
- **`mcpPath`** is `/mcp/w/<workspace>`. Every harness reaches its workspace's tools here. `claude` gets it through
  `--mcp-config`, as its only MCP server.

So MCP and models are set up once, on the app, and every worker and harness uses them.

## Doors, all under `/workers`

| Door | Who calls | What |
| --- | --- | --- |
| `POST /workers/hello` | worker | `Hello`: `{ name, machine, version, harnesses: [{ name, models: string[] }], workspaces: string[] \| null, maxConcurrentRuns, runs: string[], localServers: string[] }`. `workspaces: null` means any workspace. `runs` lists the runs it still holds. `localServers` names its own MCP servers (`WORKER_SERVERS`), only their names; left out, it is none. The answer is `{ workerId }`, and the app ends any run it gave this worker that isn't in `runs`, as its worker going away would end it. |
| `GET /workers/:workerId/channel` | worker | An SSE stream of `ChannelMessage`s (below). A heartbeat comes every 15 s. The worker counts as online while this is open. |
| `POST /workers/:workerId/claim` | worker | Asks for one queued task it can run, the oldest eligible one. The answer is `Assignment`, or 204 when there is none. The claim is atomic (`FOR UPDATE SKIP LOCKED`). |
| `POST /workers/runs/:runId/events` | worker | `{ events: RunEventInput[] }`. The app numbers them (`seq`), stores them, and publishes them live. 204, or 404 for a run the app doesn't hold. |
| `POST /workers/runs/:runId/finish` | worker | `RunFinish`: `{ outcome: 'idle' \| 'needs_you' \| 'failed', error?, messages, usage?, harnessSession? }`. It ends the run and sets the task's status from `outcome`. 204, or 404 for a run the app doesn't hold. |
| `POST /workers/runs/:runId/terminal` | worker | Raw terminal output bytes (`application/octet-stream`, one chunk per request, or a streaming body), relayed to people who are attached. Taken for a finished run too: Claude Code stays open after its run and keeps printing under that run's id. |
| `POST /workers/runs/:runId/terminal/closed` | worker | `{}`: the Claude Code that printed under this run's id exited. The app ends the run's Attach streams, drops its buffer, and `Run.terminalOpen` turns false. 204, or 404 for a run the app doesn't have. |

`ChannelMessage` is one of:

- `{ type: 'wake' }`: a task is queued that this worker may be able to take, so try `claim`.
- `{ type: 'input', runId, text }`: steering. For `agent-core`, the text joins the conversation at the next turn. For
  `claude`, it is pasted into the terminal and Enter is pressed.
- `{ type: 'keys', runId, data }`: raw keystrokes (base64) from an attached person, as Attach on the `/runs` doors
  carries them.
- `{ type: 'resize', runId, cols, rows }`: the attached terminal's size.
- `{ type: 'cancel', runId }`: the worker stops the child and finishes the run as `failed`, with the error
  "cancelled". The app has already marked the task `cancelled`.
- `{ type: 'release', runId }`: the task of this finished `claude` run was closed or stopped. The worker stops the
  Claude Code it kept open after the run, unless a later run of the task is in it now, and posts `terminal/closed`.

`ClaimAnswer`:
`{ runId, taskId, workspace, harness, model, systemPrompt: string | null, messages: ChatMessage[], modelsPath, mcpPath,
harnessSession: string | null }`.

- `messages` is the task's conversation so far, in OpenAI chat format, ending with the newest user message.
- `systemPrompt` is the caller's: the task's `system_prompt`, put before the conversation. Null for none.
- `harnessSession` is what the last run's `finish` returned. For `claude`, it is the Claude session id to resume.
  A `claude` task with one is assigned only to the worker that ran its latest `claude` run while that worker is
  online; any other worker gets `null`.

## A `claude` run's Claude Code outlives the run

After every finish (`idle` or `needs_you`) the worker keeps Claude Code open, so a person can attach, and the task's
next run pastes its message into the same terminal. It stops a kept Claude Code when the app sends `release`, when
it has waited `idleCloseMs` (1 hour by default, `WORKER_CLAUDE_IDLE_CLOSE_MS`), when more than `maxKeptSessions`
(4, `WORKER_CLAUDE_MAX_KEPT_SESSIONS`) are kept (the one kept longest goes), and when the worker stops. Each time
Claude Code exits, for any reason, the worker posts `terminal/closed` under the run its output went to last. A kept
Claude Code is not a run: it doesn't count against `maxConcurrentRuns`. A run handed a session id starts Claude Code
with `--resume <id>`; a run with none starts a fresh `--session-id` and replays the conversation into it.

`RunEventInput` is agent-core's run event shape: an object with a `kind` (`output`, `thinking`, `tool-call`,
`tool-result`, …), kept as the app stores it. The app numbers it (`seq`).

## Lifecycle

1. **Start:** the worker sends `hello` and opens `channel`. It then calls `claim` once, and again on every `wake`
   while it is under `maxConcurrentRuns`.
2. **A claim** makes a `runs` row (`running`) and sets the task to `running`.
3. **The run:** the worker starts the harness as a child process, posts its events, and then posts `finish`.
4. **When `channel` closes,** the app waits a grace period (`WORKER_DEFAULTS.reconnectGraceMs`, 30 s) for the worker
   to come back. If it doesn't, each of its running runs ends `failed`. Its task goes back to `queued` if it has no
   earlier failed retry, and to `failed` if it has.