# Domain model

ai-router is **one app where tasks get done**. It keeps every concept in its own Postgres: the workspaces and their
tasks, the runs that did them, the workers that ran them, and the providers and servers they used. This file says
what the code does now; [`design/one-app.md`](design/one-app.md) and
[`design/round-4-contracts.md`](design/round-4-contracts.md) are the plans it was built from. Where a concept has only
its table so far, it says so.

## Purpose

One router and one remote agent provider: apps reach every provider's models on `/v1`, a workspace's tools on
`/mcp/w/<workspace>`, and its agents on root `/mcp`. An agent's loop runs on a worker on someone's
machine, never in the app that asked; the app follows its task by id until the answer comes back.
The web app sets workspaces up and shows the machines; it doesn't start or show tasks.

## Concepts

| Concept | What it is | Owner |
| --- | --- | --- |
| **Workspace** | Where tasks get done, named by a slug in the URL (`/mcp/w/<slug>`, agent names). It has its tasks, the servers its tasks may use, its runners, the workers that serve it, and its tool mode. | `workspaces`; `server/workspaces/` |
| **Tool mode** | How a workspace's `/mcp/w/<slug>` offers its tools: every tool (`list`, the default), or `search_tools`, `load_tools` and `call_tool` in their place (`loader`), for a client that sends every listed schema with every request. The same tools are reached either way. | `ToolMode` in `server/workspaces/vocabulary.ts`; `server/tools/loader-offer.ts`, `server/tools/tool-search.ts` |
| **Workspace server** | A server whose tools a workspace may use, with the workspace's overrides of its config: env and headers set over the server's (sealed), and args and url in place of the server's. A link with any override runs an instance of its own. | `workspace_servers`; `server/tools/link-overrides.ts`, `server/workspaces/server-overrides.ts` |
| **Runner** | A way a workspace's tasks run: a harness and a model (an agent-core or opencode one names its provider, `<provider>/<model>`, or a pool), switched on in the workspace's Models tab from what its workers offer, each switch saving the set at once. It is named from the model (`sonnet`, `qwen3:32b`), with the harness added only to tell two apart. The set is replaced as a whole, and a runner switched on again keeps its id. Its `worker_id` and `machine_id` are left null: the claim still honours them, but nothing sets them. | `workspace_runners`; `server/workspaces/runners.ts` |
| **Agent** | A workspace's tools with one of its runners, named `<workspace>/<runner>`; every task runs on the runner it was started on. Derived from its runners, never stored; a workspace with no runners has none. Calling one makes or continues a task. | `server/agents/catalogue.ts` |
| **Workspace worker** | A worker picked to serve a workspace. With none picked, any worker that serves it does. | `workspace_workers` |
| **Task** | A session of work in a workspace: a title, its conversation, an optional system prompt (the caller's: `run_agent`'s `system`, handed to each run before the conversation), a runner and a status. It lives on after it is done, and a new message reopens it. Started, sent to and stopped through root `/mcp`; closed and retried only in `server/tasks/service.ts`. `/graphql` only reads and deletes it. | `tasks`, `task_messages`; `server/tasks/` |
| **Task status** | `queued` → `running` → `needs_you` / `idle` → `done` / `failed` / `cancelled`. | `TaskStatus` in `server/tasks/vocabulary.ts` |
| **Message** | One entry of a task's conversation, numbered from 1, in OpenAI chat's shape, with a role (`system`, `user`, `assistant`, `tool`). One a run's finish stored (its answer, tool calls, the steering it took) is linked to that run; any other is a **prompt**, sent by a person or an app while no run held the task. | `task_messages` (`run_id`) |
| **Run** | One pickup of a task by a worker, from its claim to the end of that turn, with its events, usage, worker and harness. It knows the last message it was handed at its claim (`handed_seq`), so each prompt is told before the first run handed it. Status `running` → `completed` / `needs_you` / `failed` / `cancelled`. It is **open** while `ended_at` is null. | `runs`, `run_events`; `server/runs/` |
| **Run event** | One event of a run, as agent-core shapes it (its `kind`, such as `output`, `thinking`, `tool-call`, `tool-result`, kept as text), numbered by the app. | `run_events` |
| **Worker** | A program on a machine that dials in, says which workspaces, harnesses and models it serves, and claims queued tasks. It may have MCP servers of its own (`WORKER_SERVERS`, such as git or its files), whose tools its runs get beside the workspace's; it says only their names. The package is `@cubicecho/ai-router-worker` in `ai-router-worker/`. Online while its channel is open. | `workers`; `server/workers/` |
| **Channel** | A worker's open SSE stream from the app: `wake`, `input`, `keys`, `resize`, `cancel`, `release`. Kept in memory. | `server/workers/registry.ts` |
| **MCP task** | A `run_agent` call (root `/mcp`'s, or `agents__run_agent` on a workspace's `/mcp/w/<workspace>` that has the built-in server on) followed through MCP's Tasks extension (`io.modelcontextprotocol/tasks`): the task from the message the call gave it, id `<task>.<n>`, its status mapped from the task's runs. Read from stored rows, so it outlives a restart. A client without the extension gets the task id at once and checks on the task's latest MCP task with `run_agent` and `task`. | `server/agent-tools/` |
| **Live bus** | What changed, in this process: tasks by workspace, run events by task, presence. `run_agent`'s checks hear it. | `server/tasks/live.ts` |
| **Terminal** | A `claude` or `opencode` run's terminal on its worker, as Attach shows it (for `opencode`, opencode's own TUI on the run's session, opened when someone attaches): the newest 256 KiB of its output, kept in memory for whoever attaches, and the people attached now. It outlives its run (the worker keeps Claude Code, or opencode's TUI, open for the task's next run), and a later run of the task takes it over. Open from its first output until its worker says the program in it exited. | `server/runs/terminals.ts`, the `/runs` doors |
| **Machine** | A computer. It groups its workers. | `machines` |
| **Harness** | What a run runs on: `agent-core` (our loop), `claude` (Claude Code in its terminal) or `opencode` (opencode, driven over the HTTP API of an `opencode serve` the worker runs; a spike, see [`design/opencode-harness.md`](design/opencode-harness.md)). `agent-core` and `opencode` call models through the app's `/v1`; `claude` and `opencode` keep their session on the worker. | `Harness` in `server/runs/vocabulary.ts` |
| **Provider** | An OpenAI-compatible model server: a name, a base URL, a sealed API key, sealed headers sent on every call to it, and whether it is on. One turned off is left out of `/v1` (its models answer `model_not_found`) and its models can't be picked as new runners; runners already on them stay. `testProvider` asks it for its models, on or off. | `providers`; `server/providers/` |
| **Pool** | One model name on `/v1` served by several targets, each a provider's model, in order. A call that names it goes to one target whose provider is on, picked by its strategy (`least_busy`, `round_robin`, `random`); with `sticky` affinity, calls that share a key (`X-Session-Id`, `prompt_cache_key`, `user`, or a hash of the system messages and first user message) go to the target the key ranks highest, unless it runs over `max_load_factor` times the pool's average in flight. Its name has no `/` and is no provider's. One turned off is left out of `/v1` and can't be picked as a new runner's model. Never retried on another target. Written only by `savePool`. | `pools`, `pool_targets`; `server/pools/` |
| **Target load** | What one pool target has in flight now, and how its last call ended (`failed` for a 5xx or a 429, or a provider that couldn't be reached), kept in memory per provider and model, so pools that share a target share its load. Read by `poolLoad`. | `server/pools/balancer.ts` |
| **Model list** | What a provider answered when asked for its models: the models (a llama.cpp provider's running ones with the window it serves them in), or why it was skipped (`timeout`, `refused_key`, `unreachable`, `bad_answer`). Kept in memory for a minute, a failure too, and dropped when the provider's row, key or headers are written, or it is deleted. `/v1/models` and `providerModels` read it, for providers that are on; `testProvider` asks anew. | `ModelListSkip` in `server/providers/vocabulary.ts`; `server/providers/model-lists.ts` |
| **Usage** | What `/v1` answered, counted per UTC day, provider, model and workspace: the answered (2xx) calls and the input and output tokens the provider's own `usage` reported (never tokenized). One row each, added to by every call; a call through `/v1/w/<workspace>` counts to that workspace, any other to none. Read through `usageReport`, deleted by `resetUsage`, and deleted with its provider or workspace. | `usage`; `server/usage/` |
| **Server** | An MCP server, and whether it is on. Its kind says how the app reaches it: `url` (over HTTP, with sealed headers), `command` (a command the app runs with its arguments and a sealed environment), or `builtin`, the one built-in `agents` server: ai-router's own `list_agents` and `run_agent`, made by every start, served by the app in-process, and never edited or deleted (only turned on or off). Its isolation says whether its clients share one instance of it (`none`) or each opens its own by session handle (`handle`). Kept warm, it is started at boot and whenever its row or links change, not on a workspace's first request, and a command one is never stopped for idleness. One turned off is left out of every workspace's `/mcp/w/<workspace>` though its links stay, its instances are closed when it is turned off, and it refuses Restart and tries; turned on again, the next request that needs it starts it. Being linked to a workspace is its on and off per workspace. | `servers`; `ServerKind`, `ServerIsolation` in `server/servers/vocabulary.ts`; `server/servers/builtin.ts` |
| **Session handle** | An instance of a server isolated by handle, opened by one client through `<server>__open_session` on a workspace's `/mcp/w/<workspace>` and named by the random handle it answers. Every other tool of the server takes the handle as `session_handle`, and its calls run on that instance alone. Kept in memory. | `server/tools/session-handles.ts` |
| **Part** | One of the three things an install switches on and off: `models` (`/v1`), `tools` (`/mcp/w/<workspace>`) and `agents` (root `/mcp`, `/workers`, `/runs`). Agents need both of the others; at least one stays on. A part that is off keeps its doors mounted and answers 404 on them; the schema doesn't change, and the web app hides the part's tabs and lines. Kept in the `settings` row, read at boot into an in-memory holder, and written through `setFeatures`. | `Feature` in `server/app/vocabulary.ts`; `server/app/` |
| **Sealing key** | What secrets are sealed with: `AI_ROUTER_SECRET_KEY`, or one the first start made and keeps in the `settings` row. | `server/secrets/` |

## Actors

- **A person**, through the web app and `/graphql`: sets workspaces, providers, servers and runners up, and watches
  the machines (Attach is on the Machines page). There is no auth: whoever reaches the port is this actor.
- **An agent setting the app up**, through `/admin/mcp`: the same management as a person, over the same schema, as a
  curated list of MCP tools (`server/admin-mcp/tools.ts`). It writes sealed values and reads only their names.
- **An app**, through `/v1` (every provider's models as `<provider>/<model>`, and every pool that is on by its name), `/mcp/w/<workspace>` (a workspace's
  servers' tools, prompts and resources) and root `/mcp` (`list_agents`, and `run_agent` to start, check on, steer,
  continue or stop a task; MCP tasks for a client that declares the extension, on a workspace's `/mcp/w/<workspace>`
  too while it has the built-in server on). Hanging up never stops a task; `run_agent`'s `stop` and `tasks/cancel`
  do.
- **A person attached to a terminal**, through `/runs/:runId/*`: reads it, and sends keys and its size to the run's
  worker.
- **A worker**, through `/workers/*`. It reaches models and tools only through its workspace's `/v1/w/<workspace>`
  and `/mcp/w/<workspace>`, under the address it reaches the app at (`AI_ROUTER_URL`), never with a provider's key or
  a server's config.
- **A person switching parts**, through Settings → General and `setFeatures`: the doors follow at once.
- **The server at boot**: migrates, makes the sealing key, the `default` workspace and the built-in `agents` server,
  and gives the worker of each run left open its grace.

## Lifecycles

- **First start:** migrations apply; if `AI_ROUTER_SECRET_KEY` is unset and the `settings` row has no key, one is
  made and kept; if there is no workspace, `default` is made; if there is no `builtin` server, `agents` is made (unless
  a server already has that name). Each later start changes nothing.
- **A task:** `queued` → (claim) `running` → (finish) `idle` / `needs_you` / `failed`. A message on a running task
  steers its run; on any other, it is stored and the task is `queued`. Stop: queued or running → `cancelled`. Retry:
  failed or cancelled → `queued`. Close: → `done`. See [`docs/tasks.md`](docs/tasks.md).
- **A run:** made `running` by a claim; ended by its worker's finish (status from the outcome), or by its worker
  going away (`failed`). A stop marks it `cancelled` but leaves it open until one of those. One still `running` after
  `RUN_DEFAULTS.maxRunningMs` (2 hours) is marked `failed` with the error "it ran past the time limit of 120 minutes",
  its task `failed`, and its worker gets `cancel`; it too stays open until its finish or its worker going away. Its
  events are deleted `RUN_DEFAULTS.keepEventsDays` (30) after it ended; the run itself is kept.
- **A worker:** hello (upserted by name, with its machine) → channel open (online) → channel closed: a grace of
  `WORKER_DEFAULTS.reconnectGraceMs` (30 s), after which its running runs fail and their tasks are requeued once.
- **A terminal:** made by its run's first output (or by someone attaching first), which opens it (`Run.terminalOpen`);
  taken over, with its output so far, by the next run of the task that prints; closed when its worker says Claude
  Code exited (its task was closed or stopped, it waited past the worker's idle close, the worker's cap of kept
  sessions pushed it out, or the worker stopped), after 2 hours with no output, or when the app stops. Its followers
  are ended then, and the task is published when it opens or closes.
- **A task queued again:** its last worker (the one that ran its latest run on its runner's harness) is woken alone and
  is the only one that may claim it for `TASK_DEFAULTS.lastWorkerGraceMs` (3 s), while it is online, may take the task
  and is under its limit; then every worker of the workspace is woken. A task with no last worker to wait for wakes
  every worker at once, the least busy first. See [`docs/tasks.md`](docs/tasks.md).
- **A `claude` or `opencode` task's session:** lives on the worker that ran the task's latest run on that harness.
  While that worker is online the task's runs go only to it; once it is offline another worker may take the task, with
  no session.
- **A server's connection:** opened the first time a workspace's `/mcp/w/<workspace>` needs it, then shared by every
  workspace and request. A `command` server's child is stopped once nothing has used it for
  `TOOLS_DEFAULTS.commandIdleMs` (5 minutes) plus the longest a call may take, and started again by the next request
  that needs it; a `url` server stays connected. A child that crashes starts again on a later request; changing the
  row restarts it, deleting it or turning it off stops it, `restartServer` closes it until the next request needs it, and the app's
  shutdown closes every one. `Server.runtime` reads its state (`ServerState`: `stopped`, `starting`, `running`,
  `error`), pid, last error, call counts (its session handles' calls included) and open handles from the pool, never from a stored row; the counts start again with the
  app.
- **A session handle:** opened by `open_session`, which starts its own instance of the server; each call that names it
  restarts its clock; closed, with its instance, by `close_session`, after `TOOLS_DEFAULTS.handleIdleMs` (30 minutes)
  without a call, when its server's row changes or goes or stops being isolated, when it is turned off, by
  `restartServer`, and at shutdown. See
  [`docs/tools.md`](docs/tools.md).
- **A server's question:** a server asks mid-call (`elicitation/create`); the door puts it to the client whose call
  caused it, when the pool can tell which call that is and the client declared form elicitation, and declines it
  otherwise. A 2026-07-28 client gets it as `input_required`, and its call waits in memory for the retry that carries
  the answer, at most `TOOLS_DEFAULTS.questionWaitMs` (10 minutes); a 2025-era client gets it on its call's stream.
  See [`docs/tools.md`](docs/tools.md).
- **A 2025-era client's MCP session on `/mcp/w/<workspace>`:** opened by its `initialize`, bound to the workspace it
  was opened through, kept in memory until the client deletes it, 30 minutes with nothing in flight, or a restart. See
  [`docs/tools.md`](docs/tools.md).
- **A pool:** made and changed only by `savePool`, which writes it and replaces its targets in one transaction;
  deleted by `deletePool` with its targets. A target goes with its provider.
- **A resource subscription on `/mcp/w/<workspace>`:** held by a 2025-era session (`resources/subscribe`) or a
  2026-07-28 listen stream (its filter's `resourceSubscriptions`), on a namespaced URI. The door subscribes the server
  when the first client wants the URI and unsubscribes when the last lets go, by unsubscribing or by its session or
  stream closing; a server that reconnects is subscribed again. A session's log level lives as long as the session.
  Kept in memory (`server/tools/server-signals.ts`). See [`docs/tools.md`](docs/tools.md).
- **A usage count:** made by the first answered `/v1` call of its day, provider, model and workspace, added to by
  each one after, off the answer's path; deleted by `resetUsage` or with its provider or workspace.
- **A try:** one tool call, resource read or prompt get made by hand from a server's page (`callServerTool`,
  `readServerResource`, `getServerPrompt`), through the tools door's pool, counted in the server's runtime like any
  call. On a server isolated by handle it runs on an instance of its own that lives only as long as the try.
- **A workspace server's own instance:** dialled from the server's row with the link's overrides applied, the first
  time the workspace's `/mcp/w/<workspace>` needs it while the link overrides anything; restarted when the server or
  the overrides change, closed when the link goes or loses its last override, by `restartServer`, and at shutdown.
  Its calls count in the server's runtime. See [`docs/tools.md`](docs/tools.md).
- **A server's activity:** an entry for each call a workspace's door sends a server and each try, made when the call
  ends, with its params and result or error, each capped. The newest 200 per server are kept in memory; a restart or
  `clearServerActivity` forgets them. It never holds the server's sealed env or headers. See
  [`docs/tools.md`](docs/tools.md).
- **A provider's key and headers / a server's env and headers / a workspace server's env and headers:** written only
  through `setProviderApiKey`, `setProviderHeaders`, `setServerEnv`, `setServerHeaders`, `setWorkspaceServerEnv`,
  `setWorkspaceServerHeaders`, sealed before they are stored; read back only as `hasApiKey`, `headerNames`,
  `envNames`. A write of headers or env names every entry it leaves: each with a new
  value, or `keep` for the value stored under that name (copied sealed, never opened); a name left out is removed.

## Invariants

- Agents are on only while models and tools are, at least one part is on, and agents aren't turned off while a run
  is open (`setFeatures` refuses; it never stops runs itself).
- The `settings` row is never served: `app.features` reads only its switches.
- A sealed value is never served, logged or sent to a worker. A provider's key and headers are opened only to call
  that provider.
- A worker's own servers never reach the app beyond their names: their commands, URLs, env and headers stay in its
  `WORKER_SERVERS` file. In `agent-core` runs a workspace tool wins a name clash with a local one.
- A workspace's slug is unique and made of lower-case letters, digits and dashes.
- A task runs only on its own runner. Once that runner is taken off its workspace, the task takes no message and no
  retry.
- A workspace's runners are written only by `setWorkspaceRunners`; the generated API creates and updates none (it can still
  delete them).
- A pool's name has no `/` and is no provider's (`savePool` refuses one), so it never reads as a `<provider>/<model>`.
  Pools and their targets are written only by `savePool`; the generated API reads and deletes them.
- A call that names a pool is sent to one target only: a target that fails is the caller's failure, never retried.
- A `url` server has a URL; a `command` server has a command; the `builtin` server has neither (`ck_servers_reach`).
- There is at most one `builtin` server (`uq_servers_builtin`), called `agents`; every start makes it when it is
  missing. GraphQL refuses every write that reaches it (create, update, delete, env, headers, restart, try) but
  turning it on or off (`enabled`); a workspace switches it on and off like any server, and it is off until switched
  on.
- A workspace that has the `agents` server on (linked, and the server turned on) starts agents and runs none: `run_agent` refuses its agents (a start or
  a message) and `list_agents` leaves them out, so a run never sees `run_agent`.
- A workspace's overrides of a server reach only that workspace: a link with any override runs on an instance of its
  own, and a link without one never runs on another workspace's. A server turned off stays out whatever its link
  overrides, and the `builtin` server takes no overrides.
- A session handle is used only through the workspace it was opened in, and only for its own server; a refusal reads
  the same whether the handle exists or not. A handle is random bytes, never an id. At most
  `TOOLS_DEFAULTS.maxHandlesPerServer` (16) are open on one server. Two handles never share an instance.
- A 2025-era session on `/mcp/w/<workspace>` is served only through the workspace it was opened in; through another,
  it is answered as unknown.
- A workspace's notifications (list changes, log lines, resource updates) reach only that workspace's clients: each
  workspace has its own MCP handler. A resource update reaches only the clients subscribed to its URI.
- A server's question reaches only the client of the call that caused it: a waiting call is resumed only by the
  random `requestState` it was given, through its own workspace and for its own tool, once.
- A task's messages are numbered 1, 2, … without repeats (`uq_task_messages_task_id_seq`); only the app writes them.
- A message a run's finish stores carries the run's id; a prompt carries none. A run's `handed_seq` is the
  conversation's last seq at its claim, so it never falls as later runs start.
- Runs, run events, workers and machines are written only by the app's doors, never by generated mutations. Tasks
  are made and moved only by the task mutations and doors; generated GraphQL reads and deletes them.
- **One claim per task:** a task is claimed in one transaction (`FOR UPDATE SKIP LOCKED`) that makes its run and sets
  it `running`, so two workers never take one task.
- A worker holds at most `max_concurrent_runs` open runs.
- Placement never delays a task with no last worker to wait for, and a last worker that is offline, full or can't take
  the task holds it back from no one. The claim's filter (`server/tasks/placement.ts`) is what keeps a task for its last
  worker; the wake only follows it.
- A task goes back to the queue after its worker went away at most once (`retries`); the next time it fails.
- A finish only moves its task when the run was still `running`; a stopped run's finish leaves the task as it is.
- No run stays `running` much past `RUN_DEFAULTS.maxRunningMs`: a sweep every `timeLimitCheckMs` (a minute) fails
  it as a stop does. A run's events outlive its end by at most `keepEventsDays` plus a prune interval (6 hours); only
  `run_events` are pruned, never runs, tasks or messages, so an old run keeps its status, usage and messages but has
  no timeline.
- A worker name is one worker id, and a machine name one machine id, for as long as their rows live.
- The channel registry, the live bus, the terminals, the model lists, the pools' target loads, the session handles, `/mcp/w`'s 2025-era
  sessions and resource subscriptions, the calls waiting on an answer, the servers' activity logs and the providers that refused `stream_options.include_usage` are in
  memory: the app runs as one process.
- Usage is written only by `/v1`, never by generated mutations, and a count that fails to be written never fails the
  call. Tokens are only what the provider reported; a call whose answer reported none counts as a call.
- Keys and resizes for a run go only to the worker in its `worker_id`, whatever the run's status; never to another.
- A `claude` or `opencode` run gets the task's `harnessSession` only on the worker that ran the task's latest run on
  that harness (`SESSION_HARNESSES`); on any other worker it gets none, since the session lives on that worker's disk.
- Deleting a workspace deletes its tasks, runners and links; deleting a task deletes its messages and runs.

## Glossary

- **Door:** an HTTP entry point other than `/graphql`: `/v1`, `/v1/w/<workspace>`, `/mcp/w/<workspace>`, `/mcp`,
  `/admin/mcp`, `/workers/*`, `/runs/*`.
- **Sealed:** encrypted at rest with the sealing key (AES-256-GCM). Owner: `server/secrets/secret-box.ts`.
- **Step:** one of the four build steps in [`design/one-app.md`](design/one-app.md). Step 1 is the app, its tables,
  its schema and the UI shell.
