# Worker protocol (MVP)

How a worker and the app talk. Both sides import the types from one file, `protocol/worker.ts` (zod schemas plus their
inferred types). The worker imports nothing else from the app. There is no auth in the MVP.

## The worker is a client of the space's own doors

A run never gets provider keys or MCP server configs. Its assignment carries two URLs on the app:

- **`modelsUrl`** is `<app>/s/<space>/v1`. The `agent-core` harness calls models here, the same way any app would.
- **`mcpUrl`** is `<app>/s/<space>/mcp`. Every harness reaches the space's tools here. `claude` gets it through
  `--mcp-config`.

So MCP and models are set up once, on the app, and every worker and harness uses them.

## Doors, all under `/workers`

| Door | Who calls | What |
| --- | --- | --- |
| `POST /workers/hello` | worker | `Hello`: `{ name, machine, version, harnesses: [{ name, models: string[] }], spaces: string[] \| null, maxConcurrentRuns, runs: string[] }`. `spaces: null` means any space. `runs` lists the runs it still holds. The answer is `{ workerId }`, and the app ends any run it gave this worker that isn't in `runs`. |
| `GET /workers/:workerId/channel` | worker | An SSE stream of `ChannelMessage`s (below). A heartbeat comes every 15 s. The worker counts as online while this is open. |
| `POST /workers/:workerId/claim` | worker | Asks for one queued task it can run. The answer is `Assignment`, or 204 when there is none. The claim is atomic (`FOR UPDATE SKIP LOCKED`). |
| `POST /workers/runs/:runId/events` | worker | `{ events: RunEventInput[] }`. The app numbers them (`seq`), stores them, and publishes them live. |
| `POST /workers/runs/:runId/finish` | worker | `RunFinish`: `{ outcome: 'idle' \| 'needs_you' \| 'failed', error?, messages, usage?, harnessSession? }`. It ends the run and sets the task's status from `outcome`. |
| `POST /workers/runs/:runId/terminal` | worker | Step 4. Raw terminal output bytes (`application/octet-stream`, one chunk per request, or a streaming body), relayed to people who are attached. Taken for a finished run too: a `needs_you` Claude Code keeps printing under its run's id. |

`ChannelMessage` is one of:

- `{ type: 'wake' }`: a task is queued that this worker may be able to take, so try `claim`.
- `{ type: 'input', runId, text }`: steering. For `agent-core`, the text joins the conversation at the next turn. For
  `claude`, it is pasted into the terminal and Enter is pressed.
- `{ type: 'keys', runId, data }`: step 4. Raw keystrokes (base64) from an attached person.
- `{ type: 'resize', runId, cols, rows }`: step 4.
- `{ type: 'cancel', runId }`: the worker stops the child and finishes the run as `failed`, with the error
  "cancelled". The app has already marked the task `cancelled`.

`Assignment`:
`{ runId, taskId, space, harness, model, systemPrompt: string | null, messages: ChatMessage[], modelsUrl, mcpUrl,
harnessSession: string | null }`.

- `messages` is the task's conversation so far, in OpenAI chat format, ending with the newest user message.
- `harnessSession` is what the last run's `finish` returned. For `claude`, it is the Claude session id to resume.

`RunEventInput` is agent-core's run event shape: `text`, `thinking`, `tool_call`, `tool_result`, `status`, `error`,
`usage`. Use agent-core's type where it exists.

## Lifecycle

1. **Start:** the worker sends `hello` and opens `channel`. It then calls `claim` once, and again on every `wake` while
   it is under `maxConcurrentRuns`.
2. **A claim** makes a `runs` row (`running`) and sets the task to `running`.
3. **The run:** the worker starts the harness as a child process, posts its events, and then posts `finish`.
4. **When `channel` closes,** the app waits a grace period (`WORKER_DEFAULTS.reconnectGraceMs`, 30 s) for the worker
   to come back. If it doesn't, each of its running runs ends `failed`. Its task goes back to `queued` if it has no
   earlier failed retry, and to `failed` if it has.
