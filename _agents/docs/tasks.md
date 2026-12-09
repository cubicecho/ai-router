# Tasks

A task is a session of work in a workspace: a title, its conversation, a runner and a status. Apps start and steer
tasks through a workspace's `/v1` and `/mcp`; `/graphql` only reads them (the generated `tasks`, `runs` and
`runEvents`) and deletes them. Workers claim them through `/workers` ([workers.md](workers.md)).

## Lifecycle

- `queued` → `running`: a worker claims it.
- `running` → `idle` / `needs_you` / `failed`: the run's finish says so. → `queued` once if its worker goes away.
- `queued` / `running` → `cancelled`: stop.
- `failed` / `cancelled` → `queued`: retry.
- `idle` / `needs_you` / `done` / `failed` / `cancelled` → `queued`: a new message.
- any → `done`: close.

| Action | In `server/tasks/service.ts` | What happens |
| --- | --- | --- |
| Start | `startTask(runtime, { workspace, message, title, runnerId })` | A `queued` task with the message as its first. Left out, the title is the message's first line (up to 80 characters) and the workspace's runner picks it. |
| Send | `sendToTask(runtime, taskId, text)` | **Running:** the text goes to the run's worker as `input` (steering). It is not stored then: it comes back in the run's finish, with what the run added. Refused (CONFLICT) while the worker is offline. **Any other status:** the message is stored and the task is `queued`. |
| Stop | `stopTask(runtime, taskId)` | Queued or running only. The task and its run are `cancelled`, and the worker gets `cancel`. A Claude Code kept open after its last `claude` run is released. |
| Close | `closeTask(runtime, taskId)` | `done`. A running run is cancelled first, and a Claude Code kept open after its last `claude` run is released. |
| Retry | `retryTask(runtime, taskId)` | Failed or cancelled only: `queued`. |

Every time a task becomes `queued`, each online worker that may serve its workspace gets `wake` on its channel, the
worker holding its Claude Code session first.

**Released** means the worker that ran the task's latest `claude` run, once that run has finished, gets `release`
for it and stops the Claude Code it kept open. An offline worker is sent nothing; it stops the session once it has
waited its idle close (an hour by default).

**The claim** takes the oldest queued task (by when it last changed) the worker may run, in one transaction with
`FOR UPDATE SKIP LOCKED`, so two workers never take one task. The worker may take it when:

- it serves the workspace: its `workspaces` is null or names it, and the workspace lists no workers or lists it;
- it is under its `maxConcurrentRuns` (a cancelled run still counts until its worker finishes it);
- it offers the runner's harness, with the runner's model (an empty model list is any model);
- the runner's worker and machine, when set, are it and its machine (`setWorkspaceRunners` leaves them null);
- **for a `claude` task with a session** (`harnessSession`), it is the worker that ran the task's latest `claude` run,
  while that worker is online. Claude Code keeps its session in that worker's `~/.claude`, and may still be open
  there. While the worker is busy, the task waits for it.

When that worker is offline or deleted, any worker that may run the task takes it, and its assignment's
`harnessSession` is `null`: the worker replays the conversation so far into a new session instead of failing
`--resume`. The session then lives on the new worker.

The run keeps the seq of the last message it was handed as `handedSeq`.

The task's runner is its own, else the workspace's default, else the workspace's first. **With no runner, nothing can claim
its tasks: they stay queued.** The assignment carries the task's `systemPrompt` (null for none), which the harness
puts before the conversation.

**A run's finish** appends the messages it added, each with the run's id in `runId`, and sets the task from its outcome: `idle`, `needs_you` or `failed`.
A finish with the error `cancelled` (the worker stopped it for the app) leaves the task `cancelled`. A stopped run
stays open until its finish arrives or its worker goes away.

**A worker that goes away** (its channel closed for 30 s) has its running runs failed: each task goes back to
`queued` once (`retries` 0 → 1), and fails the second time. A hello that doesn't name a run the app gave that worker
ends it the same way. At boot, each run the last process left open gets its worker's grace.

## Runners

A workspace's runners are the harness and model pairs ticked on its settings, from what its picked workers offer (every
worker's, while none is picked): `claude` with the models their Claude Code names, `agent-core` with each provider's
models as `<provider>/<model>`. They are set as a whole:

```graphql
input RunnerPick { harness: String!, model: String! }
setWorkspaceRunners(workspace: String!, runners: [RunnerPick!]!, default: RunnerPick): Workspace!
```

In one transaction it:

- replaces the workspace's runners with the picks, keeping the id of each runner whose harness and model is picked again,
  so the tasks that name it keep it; a task whose runner is dropped names none, and runs on the default;
- names each from its model's last part (`sonnet`, `qwen3:32b`), adding the harness only where two share a name, and
  the whole model where that is still not enough;
- makes one the default: `default` when sent, else the old default while it is picked, else the first; none for an
  empty set.

It refuses (BAD_USER_INPUT) a harness that is neither `agent-core` nor `claude`, an empty model, an `agent-core`
model that names no provider or one that doesn't exist, and a `default` that isn't picked; nothing changes then.
Runners have no generated create or update.

`Worker.online` says whether a worker's channel is open, and `Run.terminalOpen` whether a run's terminal is
([attach.md](attach.md)). Both are in one process's memory: one replica only.

## `/s/<workspace>/v1`: runners as models

`GET /v1/models` lists `agent` (the workspace's default runner) and each runner by name. A chat completion whose `model`
is one of them:

- with no `X-Task-Id`, starts a task with the request's **last user message** (the rest of `messages` is not carried
  over: the task keeps its own conversation);
- with `X-Task-Id`, sends the message to that task of the workspace (steering it if it is running);
- waits for the task to be `idle` or `needs_you`, and answers its last assistant message as a chat completion, with
  `x-task-id` in the response headers. `stream: true` gets one chunk and `[DONE]`.

A task that ends otherwise answers 502 with the run's error. A wait past 10 minutes answers 504; the task goes on, and
`X-Task-Id` continues it.

## `/s/<workspace>/mcp`: task tools

Beside the workspace's servers' tools:

| Tool | Arguments | Answer (JSON text) |
| --- | --- | --- |
| `start_task` | `message`, `title?`, `runner?` (a runner's name) | `{ taskId, title, status }`, at once. |
| `get_task` | `taskId` | `{ taskId, title, status, answer, error }`: `answer` is the last assistant message. |
| `send_to_task` | `taskId`, `text` | `{ taskId, status }`. |

A long task is started, then checked on.
