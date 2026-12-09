# Tasks

A task is a session of work in a space: a title, its conversation, a runner and a status. People start and steer
tasks through `/graphql`; apps do it through a space's `/v1` and `/mcp`. Workers claim them through `/workers`
([workers.md](workers.md)).

## Lifecycle

- `queued` → `running`: a worker claims it.
- `running` → `idle` / `needs_you` / `failed`: the run's finish says so. → `queued` once if its worker goes away.
- `queued` / `running` → `cancelled`: stop.
- `failed` / `cancelled` → `queued`: retry.
- `idle` / `needs_you` / `done` / `failed` / `cancelled` → `queued`: a new message.
- any → `done`: close.

| Action | GraphQL | What happens |
| --- | --- | --- |
| Start | `startTask(space, message, title, runnerId)` | A `queued` task with the message as its first. Left out, the title is the message's first line (up to 80 characters) and the space's runner picks it. |
| Send | `sendToTask(taskId, text)` | **Running:** the text goes to the run's worker as `input` (steering). It is not stored then: it comes back in the run's finish, with what the run added. Refused (CONFLICT) while the worker is offline. **Any other status:** the message is stored and the task is `queued`. |
| Stop | `stopTask(taskId)` | Queued or running only. The task and its run are `cancelled`, and the worker gets `cancel`. A Claude Code kept open after its last `claude` run is released. |
| Close | `closeTask(taskId)` | `done`. A running run is cancelled first, and a Claude Code kept open after its last `claude` run is released. |
| Retry | `retryTask(taskId)` | Failed or cancelled only: `queued`. |

Every time a task becomes `queued`, each online worker that may serve its space gets `wake` on its channel, the
worker holding its Claude Code session first.

**Released** means the worker that ran the task's latest `claude` run, once that run has finished, gets `release`
for it and stops the Claude Code it kept open. An offline worker is sent nothing; it stops the session once it has
waited its idle close (an hour by default).

**The claim** takes the oldest queued task (by when it last changed) the worker may run, in one transaction with
`FOR UPDATE SKIP LOCKED`, so two workers never take one task. The worker may take it when:

- it serves the space: its `spaces` is null or names it, and the space lists no workers or lists it;
- it is under its `maxConcurrentRuns` (a cancelled run still counts until its worker finishes it);
- it offers the runner's harness, with the runner's model (an empty model list is any model);
- the runner's worker and machine, when set, are it and its machine (`setSpaceRunners` leaves them null);
- **for a `claude` task with a session** (`harnessSession`), it is the worker that ran the task's latest `claude` run,
  while that worker is online. Claude Code keeps its session in that worker's `~/.claude`, and may still be open
  there. While the worker is busy, the task waits for it.

When that worker is offline or deleted, any worker that may run the task takes it, and its assignment's
`harnessSession` is `null`: the worker replays the conversation so far into a new session instead of failing
`--resume`. The session then lives on the new worker.

The run keeps the seq of the last message it was handed as `handedSeq`.

The task's runner is its own, else the space's default, else the space's first. **A space with no runners** runs its
tasks on `agent-core` with its first model, named `<provider>/<model>`. **With no model either, nothing can claim its
tasks: they stay queued.**

**A run's finish** appends the messages it added, each with the run's id in `runId`, and sets the task from its outcome: `idle`, `needs_you` or `failed`.
A finish with the error `cancelled` (the worker stopped it for the app) leaves the task `cancelled`. A stopped run
stays open until its finish arrives or its worker goes away.

**A worker that goes away** (its channel closed for 30 s) has its running runs failed: each task goes back to
`queued` once (`retries` 0 → 1), and fails the second time. A hello that doesn't name a run the app gave that worker
ends it the same way. At boot, each run the last process left open gets its worker's grace.

## Runners

A space's runners are the harness and model pairs ticked on its settings, from what its picked workers offer (every
worker's, while none is picked): `claude` with the models their Claude Code names, `agent-core` with each provider's
models as `<provider>/<model>`. They are set as a whole:

```graphql
input RunnerPick { harness: String!, model: String! }
setSpaceRunners(space: String!, runners: [RunnerPick!]!, default: RunnerPick): Space!
```

In one transaction it:

- replaces the space's runners with the picks, keeping the id of each runner whose harness and model is picked again,
  so the tasks that name it keep it; a task whose runner is dropped names none, and runs on the default;
- names each from its model's last part (`sonnet`, `qwen3:32b`), adding the harness only where two share a name, and
  the whole model where that is still not enough;
- makes one the default: `default` when sent, else the old default while it is picked, else the first; none for an
  empty set;
- makes the space's models (what its `/v1` forwards) the provider models of its `agent-core` runners.

It refuses (BAD_USER_INPUT) a harness that is neither `agent-core` nor `claude`, an empty model, an `agent-core`
model that names no provider or one that doesn't exist, and a `default` that isn't picked; nothing changes then.
Runners and space models have no generated create or update.


Subscriptions over SSE on `/graphql` (send `accept: text/event-stream`):

- `taskChanged(space: String!): Task!` — any task of the space, each time it changes.
- `runEventAdded(taskId: ID!): RunEvent!` — each event of the task's runs once stored, in order. It follows from the
  moment it starts: read `history { runs { id timeline { … } } }` first.

`Run.timeline` is a run's events in order with each stretch of `thinking` or `output` (one exchange, not nested)
joined into one event carrying the `seq` of its last, so a run of thousands of tokens reads as a few blocks. It is
unpaged, and needs `id` selected beside it. Live events whose `seq` is at or below the last one read are already in it.

`Worker.online` says whether a worker's channel is open. All of this is in one process's memory: one replica only.

## History

`Task.history(before: String, limit: Int): TaskHistory!` reads a task's runs a page at a time, newest page first:

```graphql
history(limit: 10) {
  runs { id status startedAt endedAt handedSeq timeline { seq kind data } }  # the page's runs, oldest first
  messages { id seq runId role content }                                    # by seq
  before    # the next, older page's cursor; null when there is none
  hasMore
}
```

- A page is the newest `limit` runs (10 unless asked, at most 50; below 1 is refused) older than `before`, by
  `startedAt` then `id`. Each brings its whole `timeline`, which is why it is paged by runs.
- Its `messages` are those its runs' finishes stored (`runId` is one of them), and the **prompts** (`runId` null) that
  came before them: a prompt is on the page of the first run handed it (its seq is at most that run's `handedSeq`).
  The newest page also has the prompts no run has been handed yet, such as a reply still queued; the oldest has the
  first message.
- `before` is opaque: pass the one a page gave. Anything else is refused with `BAD_USER_INPUT`.
- A page costs its runs times what one run's selection costs, as the generated lists do.

## `/s/<space>/v1`: runners as models

`GET /v1/models` lists `agent` (the space's default runner) and each runner by name. A chat completion whose `model`
is one of them:

- with no `X-Task-Id`, starts a task with the request's **last user message** (the rest of `messages` is not carried
  over: the task keeps its own conversation);
- with `X-Task-Id`, sends the message to that task of the space (steering it if it is running);
- waits for the task to be `idle` or `needs_you`, and answers its last assistant message as a chat completion, with
  `x-task-id` in the response headers. `stream: true` gets one chunk and `[DONE]`.

A task that ends otherwise answers 502 with the run's error. A wait past 10 minutes answers 504; the task goes on, and
`X-Task-Id` continues it.

## `/s/<space>/mcp`: task tools

Beside the space's servers' tools:

| Tool | Arguments | Answer (JSON text) |
| --- | --- | --- |
| `start_task` | `message`, `title?`, `runner?` (a runner's name) | `{ taskId, title, status }`, at once. |
| `get_task` | `taskId` | `{ taskId, title, status, answer, error }`: `answer` is the last assistant message. |
| `send_to_task` | `taskId`, `text` | `{ taskId, status }`. |

A long task is started, then checked on.
