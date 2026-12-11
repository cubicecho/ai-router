# Root `/mcp`: agents as tools

`/mcp` is ai-router's own MCP server: two tools, `list_agents` and `run_agent`, and MCP's Tasks extension
(`io.modelcontextprotocol/tasks`) for following the work `run_agent` starts. A client without the extension checks
on the work with `run_agent` itself. It serves 2026-07-28 clients and
2025-era ones on the same URL. Only the exact path: a workspace's tools are at `/mcp/w/<workspace>`
([tools.md](tools.md)). No auth: trusted networks only.

The same two tools are a workspace's `agents__list_agents` and `agents__run_agent` on `/mcp/w/<workspace>` once it
switches the built-in `agents` server on ([tools.md](tools.md)), served by the same code in-process. That endpoint
declares the same Tasks extension while the server is on, so everything below holds there too, with the tools'
`agents__` names.

Code: `server/agent-tools/` (`tools.ts` holds the two tools, `door.ts` root `/mcp`). Tunables: `AGENT_TOOLS_DEFAULTS`
in `server/defaults.ts`.

## Agents

An agent is a workspace's tools with one of its runners. It is not stored: it is read from the workspace's runners.

Each is named `<workspace>/<runner>` and runs on that runner. The slug ends at the first `/`; a runner's name may hold
more.

A workspace with no runners has no agents. A workspace that has the built-in `agents` server on starts agents and
runs none: its agents take no work.

## The tools

**`list_agents()`** answers every agent that takes work, as text (JSON) and as `structuredContent: { agents }`, each
`{ name, workspace, runner, harness, model }`. Agents of a workspace that has the `agents` server on are left out.

**`run_agent({ agent?, message?, system?, task?, stop? })`**

| Arguments | Does |
| --- | --- |
| `agent`, `message`, `system?` | Starts a task in the agent's workspace, on its runner, `system` as its `system_prompt` and `message` as its one message. Queued. |
| `task`, `message` | Sends the task a message (`sendToTask`): a running task is steered, any other one (`idle`, `needs_you`, `failed`, …) gets the message and is queued again. `system` is ignored. |
| `task` | Checks on the task. |
| `task`, `stop: true` | Stops it: a queued or running task is cancelled (`stopTask`; its run's worker is told), one that asks something is closed (`closeTask`). An ended task is refused. |

- `task` is an ai-router task id (an answer's `task.id`), or an MCP task id `<task>.<n>`, which names its ai-router
  task. With `agent` as well, the task must be that agent's workspace's.
- An agent of a workspace that has the `agents` server on is refused, for a start and for a message to one of its
  tasks: the result says it takes no work. Checking or stopping such a task still works.
- An unknown agent (a bare `<workspace>` is none: there is no default runner), an unknown task, an empty message,
  missing arguments, a task whose runner was taken off, or a running task whose worker is offline is a result with
  `isError: true`.

Then what the client gets depends on whether it declared the Tasks extension.

## A client that declared the Tasks extension

A 2026-07-28 client that puts `extensions: { "io.modelcontextprotocol/tasks": {} }` in its request's capabilities
gets a `CreateTaskResult` at once:

```json
{ "resultType": "task", "taskId": "0193…-….1", "status": "working", "statusMessage": "Queued: waiting for a worker to take it.",
  "createdAt": "…", "lastUpdatedAt": "…", "ttlMs": 86400000, "pollIntervalMs": 2000, "content": [] }
```

(The SDK adds the empty `content`.) The server advertises the extension in `server/discover`. A message to a task
(`task`, `message`) answers a new MCP task the same way; a check or a stop through `run_agent` answers as it does any
other client.

**The MCP task id** is `<ai-router task id>.<n>`: the task, and the conversation length from which runs answer it
(a run handed at least `n` messages). `run_agent` answers before any worker has claimed the task, so there is no run
id to name yet. The MCP task follows its ai-router task from the run that takes the message until a run ends it.

| ai-router | MCP task (`tasks/get`) |
| --- | --- |
| queued, running | `working`; `statusMessage` names the latest stored event of the latest run (`tool call: light.turn_on`, `writing`), or `Queued: waiting for a worker to take it.` |
| `needs_you` | `input_required`; `statusMessage` is the question, and `inputRequests` holds one form elicitation, keyed by the asking run's id, with one text field, `answer` |
| a run ended `completed` (task `idle`) | `completed`; `result` is the tool result (below). The first such run ends the MCP task for good |
| `failed` | `completed`, its `result` with `isError: true` and the run's error. `failed` is only for JSON-RPC errors |
| `cancelled`, `done` before an answer | `cancelled` |

**The tool result:** the run's last assistant message as text, and
`structuredContent: { task: { id, title, status, workspace }, run: { id, status, harness, model, worker, error },
toolCalls: [{ name, arguments, result }], usage }`.

**`tasks/update { taskId, inputResponses }`** answers an `input_required` task. The key must be the outstanding
request's; anything else is an invalid-params error. `accept` with `content.answer` becomes the task's next message;
`decline` or `cancel` sends "The person declined to answer.". Either way the next run is queued. The answer is an
empty result.

**`tasks/cancel { taskId }`** stops a working task (`stopTask`: the run's worker is told to stop it), or closes one
that waits for an answer (`closeTask`). It answers the task, now `cancelled`. An ended task, or an unknown id, is an
invalid-params error.

Every answer is read from the stored task, runs, run events and messages, so it holds across a restart.

## Any other client

A client that didn't declare the extension (every 2025-era client, and min-agent) never waits on a start:

- **A start** answers at once: *"Started task `<id>` on `home/qwen4`. Call `run_agent` with `{ "task": "<id>" }` to
  check on it."*, and `structuredContent: { task: { id, agent, status } }`.
- **A message** answers at once too: the task is running and its run takes the message, or it is queued again.
- **A check** (`task` alone) answers at once when the task's latest MCP task has stopped working, and otherwise waits
  up to `AGENT_TOOLS_DEFAULTS.checkWaitMs` (30 seconds) for it to. Its latest MCP task is the one its latest message
  started: a queued task's next run, or else its latest run. It answers:
  - **ended:** the tool result above (a failed run with `isError: true`);
  - **a question:** the question as text, with how to answer it (`run_agent` with `{ "task": "<id>", "message":
    "<your answer>" }`), and `structuredContent: { task, question }`;
  - **stopped or closed before an answer:** an error result;
  - **still working past the wait:** what it is doing (the `statusMessage` above), and how to check again.
- **A stop** answers the task's new status.

A client that ends its request (or cancels the call) ends only its check: the task goes on. The agent's question
reaches such a client as text, never as an elicitation form.

## A worked example

A modern client with the extension, and the `home` workspace with a `qwen4` runner:

1. `tools/call run_agent { agent: "home/qwen4", message: "Turn on the kitchen light", system: "You run a house." }`
   → `{ resultType: "task", taskId: "0193….1", status: "working" }`.
2. A worker claims the task: its assignment carries the system prompt. `tasks/get` → `working`, `statusMessage:
   "tool call: rooms.list"`.
3. The run ends `needs_you` asking "Which kitchen?". `tasks/get` → `input_required` with
   `inputRequests: { "<run id>": { method: "elicitation/create", params: { mode: "form", message: "Which kitchen?",
   requestedSchema: { … answer … } } } }`.
4. `tasks/update { taskId, inputResponses: { "<run id>": { action: "accept", content: { answer: "Upstairs" } } } }`
   → `{}`. The task is queued with "Upstairs" as its next message.
5. The next run turns the light on and ends `idle`. `tasks/get` → `completed`, `result: { content: [{ text: "The
   upstairs kitchen light is on." }], structuredContent: { task, run, toolCalls: [{ name: "light.turn_on", … }],
   usage } }`.

A 2025-era client making the same call gets the task id at step 1. `run_agent { task: "<task id>" }` waits for the
run and answers the question as text; it answers with `run_agent { task: "<task id>", message: "Upstairs" }`, which
queues the task again at once, and checks again for the reply.
