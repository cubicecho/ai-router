# Round 4 contracts (agents, models and tools on three doors)

> **Superseded in parts.** `/agents` (part B) was removed, and with it the bare `<workspace>` agent: there is no default
> runner. Agents are only `list_agents` and `run_agent`, on root `/mcp` and through the built-in `agents` server on
> `/mcp/w/<workspace>`; `run_agent` answers a start at once with the task id. What the code does now is
> [`../docs/mcp.md`](../docs/mcp.md) and [`../domain-model.md`](../domain-model.md); this page is the round as planned.

ai-router becomes the one router: `/v1` for models (llm-router's job), `/mcp/w/<workspace>` for a workspace's tools
(mcp-router's job), and `/agents` for agents, an OpenAI-shaped door whose stream also carries every run event. Root
`/mcp` is ai-router's own tools (`list_agents`, `run_agent`) on MCP's Tasks extension. The design and its reasons are
the "Remote agent models" page; this file is what the agents build against.

**Out of scope for this round:** any repo but this one (min-agent, task_server, telos follow later), auth, app tools
handed back to the caller, mid-turn steering over MCP.

## Words

- **Workspace** replaces Space everywhere: tables, columns, GraphQL, folders, the web app, the worker's protocol and
  env (`WORKER_WORKSPACES`), docs. One word for what llm-router and mcp-router also call workspaces.
- **Agent:** a workspace's tools plus one of its runners, named `<workspace>/<runner>` (`home-automator/qwen4`). The
  bare `<workspace>` is its default runner. Not a table: derived from `workspace_runners`.
- **The caller's prompt:** a task's `system_prompt`, from the system messages the request that made it carried. A
  workspace has no prompt of its own any more.

## Phase 1 (one agent, before the rest): the schema and the rename

One migration, generated, holding all of:

- `spaces` → `workspaces`; `space_runners`, `space_servers`, `space_workers` → `workspace_runners`,
  `workspace_servers`, `workspace_workers`; every `space_id` → `workspace_id`; constraint and index names follow
  (`uq_workspace_runners_workspace_id_default`, `ck_…`).
- drop `spaces.system_prompt`; drop `space_models` (it only limited `/s/<space>/v1`).
- add `tasks.system_prompt text` (nullable). The claim hands it to the run where the space's prompt went.

Then the rename through the code: `server/spaces/` → `server/workspaces/`, `spacesGraphQL` → `workspacesGraphQL`,
GraphQL `Space` → `Workspace` and every operation and argument with "space" in its name, the `default` workspace made
at first start, the worker protocol (`Hello.workspaces`, `Assignment.workspace`), `WORKER_SPACES` →
`WORKER_WORKSPACES`, the web app (routes, components, labels), tests, docs. The `/s/<slug>/…` doors keep working
under that path until phase 2 removes them. Where `space_models` was read (the `/s/` door's model check,
`setSpaceRunners`), drop the check: a runner names its provider and model itself.

## Phase 2 ownership (four agents, in parallel, from phase 1's commit)

| Agent | Owns | Must not touch |
| --- | --- | --- |
| **A: models and tools doors** | `server/models/`, `server/tools/`, the `/s/` door (`server/workspaces/doors.ts`, deleted), the run assignment's `modelsUrl` and `mcpUrl` (`server/tasks/claim.ts`, those lines), `protocol/worker.ts` comments on them, `tests/models/`, `tests/tools/`, `_agents/docs/models.md`, `_agents/docs/tools.md` | `server/tasks/door-hooks.ts` |
| **B: `/agents`** | `server/agents/` (new), the runner chat half of `server/tasks/door-hooks.ts` (moved into `server/agents/`), what `server/tasks/service.ts` needs to make a task from a conversation, `tests/agents/` (new), `tests/e2e/` (moved from GraphQL to `/agents`), `_agents/docs/agents.md` (new), `_agents/docs/tasks.md` | the task tools half of `door-hooks.ts` |
| **C: root `/mcp`** | `server/agent-tools/` (new): `list_agents`, `run_agent`, the Tasks extension; the task tools half of `server/tasks/door-hooks.ts` (deleted), `tests/agent-tools/` (new), `_agents/docs/mcp.md` (new) | the runner chat half of `door-hooks.ts` |
| **D: web and GraphQL trim** | `web/`, the hand-written task and run GraphQL (`server/tasks/graphql.ts`, `server/runs/graphql.ts`, `server/runs/timeline.ts`, `server/tasks/history.ts`), `tests/tasks/` and `tests/runs/` GraphQL tests, `tests/web/`, `_agents/docs/attach.md` | `server/tasks/service.ts` (B uses it), `tests/e2e/` (B's) |

- **Shared files:** `server/app.ts` (each adds or removes only its own mount), `schema.graphql` and
  `web/__generated__/` (regenerate; the merge regenerates again). Leave `_agents/domain-model.md`, `README.md`,
  `AGENTS.md` and the design docs alone: say in your report what they need, and they are updated after the merge.
- **The gate:** `npm run check && npm test` passes in your worktree before your last commit. D may leave a test in
  `tests/e2e/` failing only because a GraphQL mutation it removed is gone; say which.
- **Commits:** Conventional Commits, small, each passing the gate where it can. No `Co-Authored-By` or other AI
  attribution. Never push.

## A: `/v1` and `/mcp/w/<workspace>`

| Door | What |
| --- | --- |
| `GET /v1/models` | Every provider's models as `<provider>/<model>` (`owned_by` the provider's name), as llm-router's plain `/v1` lists them: each provider asked for its models (its key as a bearer token), a short timeout each, one that fails left out. |
| `POST /v1/chat/completions` (and the other `POST /v1/*` the forwarder handles now) | Forwarded to the provider named in `model`, as `/s/<space>/v1` forwards a provider model now, with no workspace limit. A runner name is `model_not_found` here: agents are on `/agents`. |
| `/mcp/w/:workspace` | The workspace's servers' tools, as `/s/<space>/mcp` serves them now, without the task tools (`extraTools` goes). |

- A run's assignment: `modelsUrl` = `<publicUrl>/v1`, `mcpUrl` = `<publicUrl>/mcp/w/<workspace>`.
- `/s/*` goes, with its tests.

## B: `/agents`

| Door | What |
| --- | --- |
| `GET /agents/models` | OpenAI's list: per workspace, `<workspace>` (its default runner) and `<workspace>/<runner>` for each runner, `owned_by` the workspace's slug. |
| `POST /agents/chat/completions` | `model` is an agent. A non-empty `tools` is a 400 (`invalid_request`, param `tools`): an agent's tools are its workspace's. **Without `X-Task-Id`:** a task in the workspace on that runner; its `system_prompt` is the request's system messages joined; its conversation is the request's other messages in order (the last must be a user message with text); queued. **With `X-Task-Id`:** the last user message continues the task, or steers it while it runs. The reply carries `X-Task-Id` and `X-Run-Id`, sent once the run is claimed. Not streamed: OpenAI's chat completion once the run ends. Streamed (`stream: true`): see below. |
| `GET /agents/tasks/:id/events?run=<runId>&after=<seq>` | SSE: the run's stored events after `seq` (the task's latest run when `run` is left out), then its live ones until the run ends, each as the event chunk below; then `[DONE]`. 404 for an unknown task. |
| `POST /agents/tasks/:id/stop` | Stops the task (the service's stop). 204, or 404. |

**The stream** (`text/event-stream`, `data: <json>` lines):

1. each run event as it is stored, as agent-core's `progressChunk(event)` writes it (a chunk with no choices and the
   event under `agent_core`): the stored `RunEvent`, with the run's id and the event's `seq`;
2. once the run ends, the answer as OpenAI content chunks (`choices[0].delta.content`), the run's usage in a usage
   chunk, a `finish_reason: "stop"` chunk, then `data: [DONE]`.

- Hanging up does **not** stop the run. A run that ends `needs_you` answers with what it asked (the last assistant
  message). A run that fails answers OpenAI's error envelope (not streamed) or an error chunk then `[DONE]`.
- The wait has the chat timeout the door has now; past it, a stream ends with a notice and `[DONE]`, a plain reply is
  504 with the task id, and the task goes on.
- `/s/<space>/v1`'s runner chat (`createRunnerChat`) moves here and its `/s/` side goes (A deletes the door).

## C: root `/mcp`

On `@cubicecho/mcp-host` (`createMcpServer`, `createMcpHttpHandler`), mounted with `app.all('/mcp', …)` so it doesn't
catch `/mcp/w/…`. Serves both protocol eras.

- `list_agents()`: the agents as `/agents/models` names them, with each runner's harness and model.
- `run_agent({ agent, message, system?, task? })`: makes a task (or, with `task`, continues one) like `/agents` does,
  then:
  - **A client that declared `io.modelcontextprotocol/tasks`** in the request's capabilities gets a
    `resultType: "task"` answer: `taskId` (the run's id), `status: "working"`, `ttlMs`, `pollIntervalMs`.
  - **Any other client** (every 2025-era one) waits for the run and gets the tool result, or after the timeout a result
    naming the task id to continue.
- The extension is an `McpExtension` (`id: 'io.modelcontextprotocol/tasks'`) in `server/agent-tools/`, with
  `ctx.capability({})` and `ctx.setRequestHandler` for `tasks/get`, `tasks/update` and `tasks/cancel`. It reads and
  writes the stored tasks and runs, so it holds across a restart. The MCP task follows its ai-router task from the run
  it started until a run ends it:

| ai-router | MCP task |
| --- | --- |
| queued, running | `working`; `statusMessage` names the latest run event ("tool call: light.turn_on") |
| `needs_you` | `input_required`; `inputRequests` is one form elicitation carrying what the agent asked, with one text field. `tasks/update`'s answer becomes the task's next message, and the next run starts. |
| `idle` | `completed`; `result` is the tool result: the answer as text, and `structuredContent: { task, run, toolCalls, usage }` |
| the run failed | `completed` with `isError: true` (`failed` is for JSON-RPC errors) |
| `tasks/cancel` | stops the task; `cancelled` |

- **First, prove the encoding:** a test that a modern-era client gets a `resultType: "task"` answer through
  mcp-host's codec untouched. If the codec strips or refuses it, stop there and report: don't reach into SDK private
  fields, and don't change mcp-host in this round.
- `start_task`, `get_task`, `send_to_task` go from the workspace door (`createTaskTools`, deleted).
- Tests run on both eras (`BOTH_ERAS` from `@cubicecho/mcp-host/testing`).

## D: the web app and the GraphQL trim

- **Goes:** the workspace's task list and New task (`web/routes/space.tsx` as it is now), the task page
  (`web/routes/task.tsx`), `web/tasks/`, `web/runs/`; the hand-written task mutations (start, send, stop, close,
  retry), the task and run-event subscriptions, `Run.timeline`, history paging, and their tests.
- **Stays:** the generated reads of tasks, runs and run events; the Machines page's query (each worker's running run,
  its task and workspace); the presence subscription if Machines uses it; `Run.terminalOpen` and anything Attach reads.
- A workspace in the sidebar opens its settings. Settings drops the system prompt field and shows the workspace's
  doors: `/mcp/w/<slug>`, and its agents as `/agents` names them.
- **Attach moves to the Machines page:** a worker's running `claude` run gets an Attach button opening the existing
  terminal dialog (`web/terminal/`).
