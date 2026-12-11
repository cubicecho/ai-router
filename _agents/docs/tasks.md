# Tasks

A task is a session of work in a workspace: a title, its conversation, the caller's prompt, a runner and a status.
Apps start, steer and follow tasks through `/agents` ([agents.md](agents.md)), where each call to an agent is a task.
Workers claim them through `/workers` ([workers.md](workers.md)).

## Lifecycle

- `queued` → `running`: a worker claims it.
- `running` → `idle` / `needs_you` / `failed`: the run's finish says so. → `queued` once if its worker goes away.
- `running` → `failed`: its run ran past the time limit.
- `queued` / `running` → `cancelled`: stop.
- `failed` / `cancelled` → `queued`: retry.
- `idle` / `needs_you` / `done` / `failed` / `cancelled` → `queued`: a new message.
- any → `done`: close.

| Action | Through | What happens |
| --- | --- | --- |
| Start | `POST /agents/chat/completions` (`startConversation` in `server/tasks/service.ts`) | A `queued` task with the call's conversation in order, its last a user message with text, and the call's system messages joined as its `systemPrompt`. The title is the last message's first line (up to 80 characters). The agent names the runner; the bare workspace leaves it to the workspace's. |
| Send | the same, with `X-Task-Id` (`sendToTask`) | **Running:** the text goes to the run's worker as `input` (steering). It is not stored then: it comes back in the run's finish, with what the run added. Refused (CONFLICT) while the worker is offline. **Any other status:** the message is stored and the task is `queued`. |
| Stop | `POST /agents/tasks/:id/stop` (`stopTask`) | Queued or running only. The task and its run are `cancelled`, and the worker gets `cancel`. A Claude Code kept open after its last `claude` run is released. |
| Close | `closeTask` | `done`. A running run is cancelled first, and a Claude Code kept open after its last `claude` run is released. |
| Retry | `retryTask` | Failed or cancelled only: `queued`. |

Every time a task becomes `queued`, the workers get `wake` on their channel:

- **A task queued again** (a new message, a retry) prefers its **last worker**: the one that ran its latest run on the
  harness its runner has now. While that worker is online, may take the task (below) and is under its
  `maxConcurrentRuns`, it is woken alone, and for `TASK_DEFAULTS.lastWorkerGraceMs` (3 s) after the task was queued
  (its `updatedAt`) only it may claim the task. Then every other worker is woken. A last worker that is offline, full
  or can't take the task is passed over at once.
- **Otherwise** (a new task, or no last worker to wait for), each online worker that may serve the workspace is woken
  at once, the least busy (fewest open runs) first.

The wake and the claim read the same rows (`server/tasks/placement.ts`), so a worker is woken alone exactly while the
claim keeps the task for it.

**Released** means the worker that ran the task's latest `claude` run, once that run has finished, gets `release`
for it and stops the Claude Code it kept open. An offline worker is sent nothing; it stops the session once it has
waited its idle close (an hour by default).

**The claim** takes the oldest queued task (by when it last changed) the worker may run, in one transaction with
`FOR UPDATE SKIP LOCKED`, so two workers never take one task. The worker may take it when:

- it serves the workspace: its `workspaces` is null or names it, and the workspace lists no workers or lists it;
- it is under its `maxConcurrentRuns` (a cancelled run still counts until its worker finishes it);
- it offers the runner's harness, with the runner's model (an empty model list is any model);
- the runner's worker and machine, when set, are it and its machine (`setWorkspaceRunners` leaves them null);
- the task is not kept for its last worker: within the grace after it was queued, while that worker is online, may take
  it and is under its limit, only that worker may claim it;
- **for a `claude` task with a session** (`harnessSession`), it is the worker that ran the task's latest `claude` run,
  while that worker is online. Claude Code keeps its session in that worker's `~/.claude`, and may still be open
  there. While the worker is busy, the task waits for it.

When that worker is offline or deleted, any worker that may run the task takes it, and its assignment's
`harnessSession` is `null`: the worker replays the conversation so far into a new session instead of failing
`--resume`. The session then lives on the new worker.

The run keeps the seq of the last message it was handed as `handedSeq`.

A task runs on its own runner. **A task whose runner was taken off its workspace is never claimed.** The assignment carries the task's `systemPrompt` (null for none): the system messages
of the `/agents` call that made it, which the harness puts before the conversation on every run.

**A run's finish** appends the messages it added, each with the run's id in `runId`, and sets the task from its outcome: `idle`, `needs_you` or `failed`.
A finish with the error `cancelled` (the worker stopped it for the app) leaves the task `cancelled`. A stopped run
stays open until its finish arrives or its worker goes away.

**A worker that goes away** (its channel closed for 30 s) has its running runs failed: each task goes back to
`queued` once (`retries` 0 → 1), and fails the second time. A hello that doesn't name a run the app gave that worker
ends it the same way. At boot, each run the last process left open gets its worker's grace.

**The running time limit:** a run still `running` 2 hours after its claim (`RUN_DEFAULTS.maxRunningMs`, checked
every minute) is stopped the way a stop does it, but it ends `failed`, not `cancelled`, since nobody asked for it: the
run keeps the error "it ran past the time limit of 120 minutes", its task is `failed` (a person may retry it or send
it a message), and its worker gets `cancel`. The run stays open until the worker's finish, which leaves both as they
are and appends what the run added, or until its worker goes away. The limit is generous because a `claude` or
`opencode` turn can work a long time; it catches a run whose worker hangs without dropping its channel.

**Pruning:** the events of a run that ended more than 30 days ago (`RUN_DEFAULTS.keepEventsDays`) are deleted, by a
sweep at start and every 6 hours, 5000 at a time. Only `run_events` go: the run (its status, error and usage), its
task and the task's messages are kept, but **a pruned run's timeline is gone**: its events read as an empty list.

## Runners

A workspace's runners are the harness and model pairs ticked on its settings, from what its picked workers offer (every
worker's, while none is picked): `claude` with the models their Claude Code names, `agent-core` with each provider's
models as `<provider>/<model>`. They are set as a whole:

```graphql
input RunnerPick { harness: String!, model: String! }
setWorkspaceRunners(workspace: String!, runners: [RunnerPick!]!): Workspace!
```

In one transaction it:

- replaces the workspace's runners with the picks, keeping the id of each runner whose harness and model is picked again,
  so the tasks that name it keep it; a task whose runner is dropped names none, and nothing runs it again: a new
  message or a retry is refused (BAD_USER_INPUT), and a new task is the way on;
- names each from its model's last part (`sonnet`, `qwen3:32b`), adding the harness only where two share a name, and
  the whole model where that is still not enough;

It refuses (BAD_USER_INPUT) a harness that is neither `agent-core` nor `claude`, an empty model, an `agent-core`
model that names no provider or one that doesn't exist; nothing changes then.
Runners have no generated create or update.

`Worker.online` says whether a worker's channel is open, and `Run.terminalOpen` whether a run's terminal is
([attach.md](attach.md)). Both are in one process's memory: one replica only.

## `/agents`: agents as models

Runners are no longer models on a workspace's `/v1`. An agent (`<workspace>/<runner>`) is a model on
`/agents`: a call makes a task from its whole conversation, or continues one by `X-Task-Id`, and its stream carries
each run event as it is stored, then the answer. [agents.md](agents.md) has the wire.

## Root `/mcp`: agents as tools

The task tools are gone from a workspace's tools. Root `/mcp` offers `list_agents` and `run_agent`. `run_agent` starts
a task and answers at once with its id; with that id it checks on the task (waiting up to `checkWaitMs`), sends it a
message (`sendToTask`: steers a running task, queues any other again), or stops it (`stopTask`, or `closeTask` for one
that asked something). A client that declares MCP's Tasks extension follows the task with `tasks/*` instead.
[mcp.md](mcp.md) has the tools and the mapping.
