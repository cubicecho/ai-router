# Domain model

ai-router is **one app where tasks get done**. It keeps every concept in its own Postgres: the spaces and their
tasks, the runs that did them, the workers that ran them, and the providers and servers they used. This file says
what the code does now (steps 1 and 3 of [`design/one-app.md`](design/one-app.md)); where a concept has only its table
so far, it says so.

## Purpose

One install, one set of concepts, one place to watch work: you open a space and see its tasks; workers on your
machines pick them up; you watch each task's runs live and steer them.

## Concepts

| Concept | What it is | Owner |
| --- | --- | --- |
| **Space** | Where tasks get done, named by a slug in the URL (`/s/<slug>/…`). It has its tasks, the models and servers its tasks may use, its runners, the workers that serve it, and an optional system prompt. | `spaces`; `server/spaces/` |
| **Space model** | A provider's model a space may use, named `<provider>/<model>` on its `/v1`. Always the models of the space's agent-core runners. | `space_models`; `server/models/`, written by `server/spaces/runners.ts` |
| **Space server** | A server whose tools a space may use. | `space_servers` |
| **Runner** | A way a space's tasks run: a harness and a model, ticked on the space's settings from what its workers offer. It is named from the model (`sonnet`, `qwen3:32b`), with the harness added only to tell two apart. The set is replaced as a whole, and a runner ticked again keeps its id. One per space is the default while it has any. Its `worker_id` and `machine_id` are left null: the claim still honours them, but nothing sets them. | `space_runners`; `server/spaces/runners.ts` |
| **Space worker** | A worker picked to serve a space. With none picked, any worker that serves it does. | `space_workers` |
| **Task** | A session of work in a space: a title, its conversation, a runner and a status. It lives on after it is done, and a new message reopens it. Started, sent to, stopped, closed and retried through `server/tasks/service.ts`. | `tasks`, `task_messages`; `server/tasks/` |
| **Task status** | `queued` → `running` → `needs_you` / `idle` → `done` / `failed` / `cancelled`. | `TaskStatus` in `server/tasks/vocabulary.ts` |
| **Message** | One entry of a task's conversation, numbered from 1, in OpenAI chat's shape, with a role (`system`, `user`, `assistant`, `tool`). One a run's finish stored (its answer, tool calls, the steering it took) is linked to that run; any other is a **prompt**, sent by a person or an app while no run held the task. | `task_messages` (`run_id`) |
| **Run** | One pickup of a task by a worker, from its claim to the end of that turn, with its events, usage, worker and harness. It knows the last message it was handed at its claim (`handed_seq`), so each prompt is told before the first run handed it. Status `running` → `completed` / `needs_you` / `failed` / `cancelled`. It is **open** while `ended_at` is null. | `runs`, `run_events`; `server/runs/` |
| **Run event** | One event of a run, as agent-core shapes it (its `kind`, such as `output`, `thinking`, `tool-call`, `tool-result`, kept as text), numbered by the app. | `run_events` |
| **Worker** | A program on a machine that dials in, says which spaces, harnesses and models it serves, and claims queued tasks. The package is `@cubicecho/ai-router-worker` in `ai-router-worker/`. Online while its channel is open. | `workers`; `server/workers/` |
| **Channel** | A worker's open SSE stream from the app: `wake`, `input`, `cancel` (and step 4's `keys`, `resize`). Kept in memory. | `server/workers/registry.ts` |
| **Live bus** | What changed, in this process: tasks by space, run events by task, presence. Subscriptions and `/v1`'s waits hear it. | `server/tasks/live.ts` |
| **Terminal** | A `claude` run's terminal on its worker, as Attach shows it: the newest 256 KiB of its output, kept in memory for whoever attaches, and the people attached now. It outlives its run (the worker keeps Claude Code open for the task's next run), and a later run of the task takes it over. Open from its first output until its worker says Claude Code exited. | `server/runs/terminals.ts`, the `/runs` doors |
| **Machine** | A computer. It groups its workers. | `machines` |
| **Harness** | What a run runs on: `agent-core` (our loop) or `claude` (Claude Code in its terminal). | `Harness` in `server/runs/vocabulary.ts` |
| **Provider** | An OpenAI-compatible model server: a name, a base URL and a sealed API key. `testProvider` asks it for its models. | `providers`; `server/providers/` |
| **Server** | An MCP server: a URL, or a command the app runs with its arguments, with a sealed environment and sealed headers. | `servers`; `server/servers/` |
| **Sealing key** | What secrets are sealed with: `AI_ROUTER_SECRET_KEY`, or one the first start made and keeps in the `settings` row. | `server/secrets/` |

## Actors

- **A person**, through the web app and `/graphql`. There is no auth: whoever reaches the port is this actor.
- **An app**, through a space's `/s/<space>/v1` and `/s/<space>/mcp`: its provider models and runners as models on `/v1`; its servers' tools and the task tools on `/mcp`.
- **A person attached to a terminal**, through `/runs/:runId/*`: reads it, and sends keys and its size to the run's
  worker.
- **A worker**, through `/workers/*`. It reaches models and tools only through its space's doors, under
  `AI_ROUTER_PUBLIC_URL`.
- **The server at boot**: migrates, makes the sealing key and the `default` space, and gives the worker of each run
  left open its grace.

## Lifecycles

- **First start:** migrations apply; if `AI_ROUTER_SECRET_KEY` is unset and the `settings` row has no key, one is
  made and kept; if there is no space, `default` is made. Each later start changes nothing.
- **A task:** `queued` → (claim) `running` → (finish) `idle` / `needs_you` / `failed`. A message on a running task
  steers its run; on any other, it is stored and the task is `queued`. Stop: queued or running → `cancelled`. Retry:
  failed or cancelled → `queued`. Close: → `done`. See [`docs/tasks.md`](docs/tasks.md).
- **A run:** made `running` by a claim; ended by its worker's finish (status from the outcome), or by its worker
  going away (`failed`). A stop marks it `cancelled` but leaves it open until one of those.
- **A worker:** hello (upserted by name, with its machine) → channel open (online) → channel closed: a grace of
  `WORKER_DEFAULTS.reconnectGraceMs` (30 s), after which its running runs fail and their tasks are requeued once.
- **A terminal:** made by its run's first output (or by someone attaching first), which opens it (`Run.terminalOpen`);
  taken over, with its output so far, by the next run of the task that prints; closed when its worker says Claude
  Code exited (its task was closed or stopped, it waited past the worker's idle close, the worker's cap of kept
  sessions pushed it out, or the worker stopped), after 2 hours with no output, or when the app stops. Its followers
  are ended then, and the task is published when it opens or closes.
- **A `claude` task's session:** lives on the worker that ran its latest `claude` run. While that worker is online
  the task's runs go only to it; once it is offline another worker may take the task, with no session.
- **A provider's key / a server's env and headers:** written only through `setProviderApiKey`, `setServerEnv`,
  `setServerHeaders`, sealed before they are stored; read back only as `hasApiKey`, `envNames`, `headerNames`.

## Invariants

- A sealed value is never served, logged or sent to a worker. A provider's key is opened only to call that provider.
- A space's `/v1` forwards only the provider models its `space_models` list; another provider model is refused
  (`model_not_offered`).
- A space's slug is unique and made of lower-case letters, digits and dashes.
- A space has at most one default runner (`uq_space_runners_space_id_default`), and exactly one while it has any.
- A space's models are the provider models of its agent-core runners: `setSpaceRunners` writes both in one
  transaction, and the generated API creates and updates neither (it can still delete them).
- A `url` server has a URL; a `command` server has a command (`ck_servers_reach`).
- A task's messages are numbered 1, 2, … without repeats (`uq_task_messages_task_id_seq`); only the app writes them.
- A message a run's finish stores carries the run's id; a prompt carries none. A run's `handed_seq` is the
  conversation's last seq at its claim, so it never falls as later runs start.
- Runs, run events, workers and machines are written only by the app's doors, never by generated mutations. Tasks
  are made and moved only by the task mutations and doors; generated GraphQL reads and deletes them.
- **One claim per task:** a task is claimed in one transaction (`FOR UPDATE SKIP LOCKED`) that makes its run and sets
  it `running`, so two workers never take one task.
- A worker holds at most `max_concurrent_runs` open runs.
- A task goes back to the queue after its worker went away at most once (`retries`); the next time it fails.
- A finish only moves its task when the run was still `running`; a stopped run's finish leaves the task as it is.
- A worker name is one worker id, and a machine name one machine id, for as long as their rows live.
- The channel registry, the live bus and the terminals are in memory: the app runs as one process.
- Keys and resizes for a run go only to the worker in its `worker_id`, whatever the run's status; never to another.
- A `claude` run gets the task's `harnessSession` only on the worker that ran the task's latest `claude` run; on any
  other worker it gets none, since the session lives in that worker's `~/.claude`.
- Deleting a space deletes its tasks, runners and links; deleting a task deletes its messages and runs.

## Glossary

- **Door:** an HTTP entry point other than `/graphql`: `/s/<space>/v1`, `/s/<space>/mcp`, `/workers/*`, `/runs/*`.
- **Sealed:** encrypted at rest with the sealing key (AES-256-GCM). Owner: `server/secrets/secret-box.ts`.
- **Step:** one of the four build steps in the design. Step 1 is the app, its tables, its schema and the UI shell.
