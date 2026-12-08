# Domain model

ai-router is **one app where tasks get done**. It keeps every concept in its own Postgres: the spaces and their
tasks, the runs that did them, the workers that ran them, and the providers and servers they used. This file says
what the code does now (step 1 of [`design/one-app.md`](design/one-app.md)); where a concept has only its table so
far, it says so.

## Purpose

One install, one set of concepts, one place to watch work: you open a space and see its tasks; workers on your
machines pick them up; you watch each task's runs live and steer them.

## Concepts

| Concept | What it is | Owner |
| --- | --- | --- |
| **Space** | Where tasks get done, named by a slug in the URL (`/s/<slug>/…`). It has its tasks, the models and servers its tasks may use, its runners, the workers that serve it, and an optional system prompt. | `spaces`; `server/spaces/` |
| **Space model** | A provider's model a space may use, named `<provider>/<model>` on its `/v1`. | `space_models`; `server/models/` |
| **Space server** | A server whose tools a space may use. | `space_servers` |
| **Runner** | A way a space's tasks run: a harness and a model, optionally tied to one worker or machine. At most one per space is the default. | `space_runners` |
| **Space worker** | A worker listed as serving a space. | `space_workers` |
| **Task** | A session of work in a space: a title, its conversation, a runner and a status. It lives on after it is done, and a new message reopens it. Table only so far. | `tasks`, `task_messages`; `server/tasks/` |
| **Task status** | `queued` → `running` → `needs_you` / `idle` → `done` / `failed` / `cancelled`. | `TaskStatus` in `server/tasks/vocabulary.ts` |
| **Message** | One entry of a task's conversation, numbered from 1, in OpenAI chat's shape, with a role (`system`, `user`, `assistant`, `tool`). | `task_messages` |
| **Run** | One pickup of a task by a worker, from its claim to the end of that turn, with its events, usage, worker and harness. Status `running` → `completed` / `needs_you` / `failed` / `cancelled`. Table only so far. | `runs`, `run_events`; `server/runs/` |
| **Run event** | One event of a run, as agent-core shapes it (`text`, `thinking`, `tool_call`, `tool_result`, `status`, `error`, `usage`), numbered by the app. | `run_events` |
| **Worker** | A program on a machine that dials in, says which spaces, harnesses and models it serves, and claims queued tasks. The package is `@cubicecho/ai-router-worker` in `ai-router-worker/`. Table only so far. | `workers`; `server/workers/` |
| **Machine** | A computer. It groups its workers. | `machines` |
| **Harness** | What a run runs on: `agent-core` (our loop) or `claude` (Claude Code in its terminal). | `Harness` in `server/runs/vocabulary.ts` |
| **Provider** | An OpenAI-compatible model server: a name, a base URL and a sealed API key. `testProvider` asks it for its models. | `providers`; `server/providers/` |
| **Server** | An MCP server: a URL, or a command the app runs with its arguments, with a sealed environment and sealed headers. | `servers`; `server/servers/` |
| **Sealing key** | What secrets are sealed with: `AI_ROUTER_SECRET_KEY`, or one the first start made and keeps in the `settings` row. | `server/secrets/` |

## Actors

- **A person**, through the web app and `/graphql`. There is no auth: whoever reaches the port is this actor.
- **An app**, through a space's `/s/<space>/v1` (its provider models, and its runners once the tasks plug in) and
  `/s/<space>/mcp` (step 2; 501 now).
- **A worker**, through `/workers/*` (step 3; 501 now). It reaches models and tools only through its space's doors.
- **The server at boot**: migrates, makes the sealing key and the `default` space.

## Lifecycles

- **First start:** migrations apply; if `AI_ROUTER_SECRET_KEY` is unset and the `settings` row has no key, one is
  made and kept; if there is no space, `default` is made. Each later start changes nothing.
- **A provider's key / a server's env and headers:** written only through `setProviderApiKey`, `setServerEnv`,
  `setServerHeaders`, sealed before they are stored; read back only as `hasApiKey`, `envNames`, `headerNames`.

## Invariants

- A sealed value is never served, logged or sent to a worker. A provider's key is opened only to call that provider.
- A space's `/v1` forwards only the provider models its `space_models` list; another provider model is refused
  (`model_not_offered`).
- A space's slug is unique and made of lower-case letters, digits and dashes.
- A space has at most one default runner (`uq_space_runners_space_id_default`).
- A `url` server has a URL; a `command` server has a command (`ck_servers_reach`).
- A task's messages are numbered 1, 2, … without repeats (`uq_task_messages_task_id_seq`); only the app writes them.
- Runs, run events, workers and machines are written only by the app's doors, never by generated mutations.
- Deleting a space deletes its tasks, runners and links; deleting a task deletes its messages and runs.

## Glossary

- **Door:** an HTTP entry point other than `/graphql`: `/s/<space>/v1`, `/s/<space>/mcp`, `/workers/*`, `/runs/*`.
- **Sealed:** encrypted at rest with the sealing key (AES-256-GCM). Owner: `server/secrets/secret-box.ts`.
- **Step:** one of the four build steps in the design. Step 1 is the app, its tables, its schema and the UI shell.
