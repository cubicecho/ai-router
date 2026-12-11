# Plan: ai-router, one app where tasks get done (greenfield MVP)

> **Superseded in parts.** The build below ran, and then
> [`round-4-contracts.md`](round-4-contracts.md) reshaped it: spaces became workspaces, `/v1` serves every
> provider's models for the whole app, a workspace's tools are at `/mcp/w/<workspace>`, agents are served on `/agents`
> and root `/mcp` instead of a task UI, and the web app sets workspaces up and shows the machines. What the code does
> now is [`../domain-model.md`](../domain-model.md); this page is the plan as first written.
>
> **Since then,** `/agents` was removed: agents are only tools, `list_agents` and `run_agent` on root `/mcp` and, through
> the built-in `agents` server, on a workspace's `/mcp/w/<workspace>`. See [`../docs/mcp.md`](../docs/mcp.md).

## Context

The cubicecho agent stack is hard to set up and use. It is four services plus Postgres, each with its own
workspaces, URLs, keys and env vars. Agents are heavy to define, workers and placement are hard to follow, and runs
are recorded in several places.

**What this builds:** a new ai-router, written from scratch as **one app with one set of concepts**, installed in one
step, with no auth for the MVP. It takes the useful behaviour of llm-router (models), mcp-router (tools) and
agent-router (workers, runs, history), and reshapes it around **tasks**.

**How it works:**
- A **space** is where tasks get done. You open it and see its tasks.
- **Workers** on your machines pick the tasks up.
- You watch each task's runs live, steer them, and attach to Claude Code.

There is no data migration and no compatibility with the old services. Code is lifted from the old repos only where
it saves time.

## The concepts

| Concept | What it is |
| --- | --- |
| **Space** | Where tasks get done, named by a slug in the URL (`/s/<space>/…`). It has: <ul><li>its **tasks**;</li><li>the **models** and **servers** its tasks may use;</li><li>its **runners**, each a harness + model, optionally tied to a worker or machine, one of them the default;</li><li>the **workers** that serve it;</li><li>an optional **system prompt**.</li></ul> |
| **Task** | The thing that drives everything: a session of work in a space, with a title, its conversation (every message, from you and from the agent), a runner, and a status. It is started from the UI, an app (`/v1`, `/mcp`), or later telos or a cron. It lives on after it's done, and a new message reopens it. |
| **Task status** | `queued` (waiting for a worker) → `running` → `needs you` (the agent asked a person) / `idle` (the turn ended; reply to continue) → `done` (you or the app closed it) / `failed` / `cancelled`. |
| **Run** | One pickup of a task by a worker: from the moment it claims the task to the end of that turn. It is recorded with its events (messages, tool calls, results), tokens, worker and harness. A task has one run per turn or retry, so its timeline is all its runs in order. |
| **Worker** | A program on a machine (a process or a container with its own limits) that dials in, says which spaces, harnesses and models it serves, and **claims queued tasks** it can run. Each run is a child process. It lives in ai-router's `ai-router-worker/` (package `@cubicecho/ai-router-worker`), kept separable. |
| **Machine** | A computer. It groups its workers. |
| **Harness** | What a run runs on: `agent-core` (our loop, with models from providers) or `claude` (Claude Code in its TUI, on your plan). A `claude` task keeps its Claude session id, so the next run resumes it. |
| **Provider** | An OpenAI-compatible model server: a URL and a key. |
| **Server** | An MCP server: a URL, or a command the app runs, with its secrets. |

**No auth in the MVP.** Anyone who can reach the port can use and change everything. The README says to use it only
on a network you trust.

## How a task goes

1. **A task is made:** in the UI (a task box and a runner picker), or by an app. It's `queued`.
2. **A worker claims it.** The worker must serve the space, be under its limits, and offer the runner's harness and
   model. The claim is atomic in Postgres (`FOR UPDATE SKIP LOCKED`), so two workers never take one task. A free
   worker is told at once over its channel, so there's no polling delay.
3. **The run:** the worker starts the harness as a child, with the task's conversation, the space's system prompt,
   servers and model. Events stream into the run and show live.
4. **Steering:** a message on a `running` task goes into the child; in `claude` it's typed into the terminal. On an
   `idle` or `needs you` task, the message queues the next run, which picks the conversation up.
5. **Closing:** a task ends `done` when you close it (or an app's request ends it), or `failed` or `cancelled`.
6. **If a worker goes away:** its run fails, and the task goes back to `queued` once (a retry), or `failed` if you
   said no retries.

**Apps use the same tasks:**
- **`/s/<space>/v1/chat/completions`:**
  - `model` = a provider's model: the call goes straight to it, with no task.
  - `model` = a runner or `agent`: it makes a task (or continues one, given `X-Task-Id`), waits for its run's answer
    and returns it, with a timeout. The task stays visible in the space.
- **`/s/<space>/mcp`:** the space's servers' tools, plus `start_task`, `get_task` and `send_to_task`. A long task is
  started, then checked on.

## The UI

| Page | Shows |
| --- | --- |
| **Space** (the main page) | The space's task list: running and queued first, with status, runner, worker and last activity. **Hide done** is on by default. A **New task** box with a runner picker. Settings: models, servers, runners, workers, system prompt, and its `/v1` and `/mcp` URLs. |
| **Task** | Its conversation and every run's timeline in order, live. A **message box** (it steers a running task, or continues an idle one). **Stop**, **Done** and **Retry**. **Attach** on a `claude` task: a live terminal you can type into. |
| **Machines** | Machines with their workers: online status, spaces, harnesses, limits, the task each is running. |
| **Providers**, **Servers** | Add, edit and test, and see their models and tools. |

## Out of the MVP

These come later, if wanted:
- auth of every kind, and multi-tenant use;
- subtasks: a task starting child tasks in its space, shown nested, with depth and budget limits. This is how fan-out
  will work;
- telos and cron starting tasks (they can already, through `/mcp`);
- pools, usage dashboards, MCP registries;
- more harnesses;
- a CLI;
- tasks started outside the app and reported in.

## Stack

- Node 26 and TypeScript, Express, graphql-yoga, drizzle, and Postgres 18 in Docker.
- **`@cubicecho/server-kit`** for errors, the logger, health, shutdown, database boot and operation limits. No auth.
- `@cubicecho/agent-core` for the loop.
- React and Vite with cubeui for the UI.
- **The worker in `ai-router-worker/`** (`@cubicecho/ai-router-worker`), its own npm package and Docker image. It imports only its own code, agent-core and
  the shared `protocol` file, so it can be extracted later for ai-router and agent-router to share.
- **New dependencies need your approval when they come up:** `node-pty` for `claude`, and xterm.js for Attach.

**Where to lift code from:**
- **providers and `/v1` forwarding:** llm-router's `gateway/`;
- **servers and `/mcp`:** mcp-router's `gateway/` and `@cubicecho/mcp-host`;
- **the worker's channel, events and harness loop:** agent-router's `worker/` and `server/runner/`;
- **`claude`:** claude-server's `src/worker/` (events, transcript, session id);
- **the timeline:** ai-router's `web/runs/`.

## The build (in the ai-router repo, on a new branch, starting fresh)

**Step 1: the app.**
- The first migration has every table:
  - `providers`, `servers`;
  - `spaces`, `space_models`, `space_servers`, `space_runners`, `space_workers`;
  - `machines`, `workers`;
  - `tasks`, `task_messages`;
  - `runs`, `run_events`.
- server-kit, the GraphQL schema, and the UI shell.
- The first start generates the key that seals server secrets, and creates a `default` space.
- A `docker-compose.yml` with the app and Postgres.

**Step 2: models and tools.**
- Providers, and `/v1` for provider models.
- Servers, and `/mcp` for a space's tools.
- The Providers and Servers pages, and the Space settings.
- *Done when:* a client on `/s/default/v1` and `/s/default/mcp` chats with a model and calls a tool.

**Step 3: tasks, workers and `agent-core`.**
- Tasks and their statuses, and the atomic claim.
- The worker package: dial in, claim, run `agent-core` as a child, stream events, and steer at the next turn.
- `/v1` and `/mcp` for tasks.
- The Space task list, the Task page (live timeline, message box, Stop, Done, Retry) and the Machines page.
- *Done when:* a task made in the UI is claimed by a worker in a container, runs with tool calls, shows live,
  continues after a reply, and the same works from `/v1`.

**Step 4: `claude`, steering it live, and Attach.**
- The TUI harness: a pseudo-terminal, hooks for ready, tools, needs-you and turn-ended, the transcript for answers
  and tokens, and the session id resumed on the next run.
- Typing a message into a running `claude` task.
- The terminal stream through the app to the browser, and Attach.
- *Done when:* a `claude` task can be steered mid-turn from the Task page, and taken over in the terminal.

The MVP is steps 1–4. Each step is its own pull requests, with tests (vitest on Postgres) and docs: a README with the
one-command install, and `_agents/docs/` per door.

## What changed from the last version of this plan

- **Tasks drive everything.** Conversations fold into tasks, and a task has many runs.
- **Workers claim tasks from a queue.** The hub no longer pushes runs at them, and "refuse, never queue" is gone.
- **Runners** are a harness + model, optionally tied to a worker. Workers say which spaces they serve.
- **The Space page is its task list,** and the Task page is where you watch, steer and attach.
- **`/mcp` gains** `start_task`, `get_task` and `send_to_task`.

## Doing it now

1. **Write the design page** `cubicecho/design/ai-router-one-app.md` in your notes with `ragdown_write`. Tag it
   `cubicecho`, `vision`, `design` and `architecture`. It contains the above, and links [[cubicecho/vision]],
   [[cubicecho/pieces]], [[cubicecho/build-order]], [[cubicecho/references/agent-infra]] and
   [[cubicecho/references/telos]]. It notes that telos's todos and ai-router's tasks overlap: telos plans the work,
   ai-router gets it done, and telos starts tasks over `/mcp`.
2. **Add one line to the Map** in `cubicecho/vision.md` with `ragdown_edit`. The page notes that `cubicecho/pieces`
   needs updating once you agree.
3. **No repo changes yet.** Step 1 starts in ai-router when you say so.

## Verification

- **The page:** `ragdown_read_doc` shows it, its links resolve, and `ragdown_recall "ai-router tasks spaces workers"`
  finds it.
- **For the build:** each step has its own "done when" check, above.
