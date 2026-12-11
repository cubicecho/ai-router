# opencode as a harness (spike)

A third harness, `opencode`, beside `agent-core` and `claude`, in the existing worker. agent-core stays the default
loop; this is a spike on `spike/opencode-harness`. Everything below was checked against **opencode v2.4.6** (the
installed binary) on 2026-12-09: a server started in a scratch folder with its own `XDG_*` folders, its
`/openapi.json` read, and sessions run against a scripted OpenAI-compatible provider and a small remote MCP server.
Where the plan guessed differently, the difference is called out under "Corrections".

## The server

- `opencode serve --hostname 127.0.0.1 --port 0` starts the v2 API and prints `server listening on <url>` on stdout.
  Port 0 works, so the worker reads the URL from that line.
- Every request needs HTTP Basic auth, user `opencode`, password from `OPENCODE_PASSWORD` in the server's
  environment. A missing or wrong password is 401.
- `GET /api/info` answers `{ version, pid, urls, ... }` once it is up: the readiness probe.
- Config, sessions and caches live under the `XDG_*` folders. The worker gives the server its own
  (`<root>/.opencode/{config,data,state,cache}`), so it never reads or writes the person's own opencode config,
  credentials, plugins or sessions, and the sessions survive a restart of the server (checked: a session made before a
  restart takes a prompt after it).
- The OpenAPI document is at `/openapi.json` (not `/docs/openapi.json`, which is the web UI's HTML).

## Config

The worker writes two files.

**The server's own global config**, `<root>/.opencode/config/opencode/opencode.jsonc`, the same for every run:

```jsonc
{
  "update": "disable",
  "share": "disabled",
  "snapshots": false,
  // opencode ships a free `opencode` provider (opencode.ai, a public key): only ours may be used.
  "policies": [
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "cubic-router", "effect": "allow" }
  ],
  // The title agent spends a model call per new session naming it. build and plan are opencode's primary agents, with
  // its coding-agent prompt: off, so an attached TUI can't switch a session to them.
  "agents": { "title": { "disabled": true }, "build": { "disabled": true }, "plan": { "disabled": true } },
  // The system plugin (ai-router-worker/harness/opencode-plugin/): see "The system prompt".
  "plugins": [{ "package": "<worker>/harness/opencode-plugin", "options": { "agent": "cubic-router" } }],
  // Last match wins. Everything built in is denied, so a run has only the workspace's tools, and the question tool.
  "permissions": [
    { "action": "*", "resource": "*", "effect": "deny" },
    { "action": "workspace_*", "resource": "*", "effect": "allow" },
    { "action": "question", "resource": "*", "effect": "allow" }
  ]
}
```

**A task's config**, `<root>/tasks/<taskId>/opencode.jsonc`, rewritten by each run of the task. A session's
*location* is its directory, and opencode loads an `opencode.jsonc` found there on top of the global one (checked with
`GET /api/config?location[directory]=…`). So the workspace's MCP server needs no plugin: each task's folder names its
own workspace.

```jsonc
{
  "default_agent": "cubic-router",
  // The run agent. No "system" when the run has no system prompt.
  "agents": { "cubic-router": { "mode": "primary", "system": "<assignment.systemPrompt>" } },
  "providers": {
    "cubic-router": {
      "name": "ai-router",
      "package": "@ai-sdk/openai-compatible",   // opencode maps it to its own openai-compatible package
      "settings": { "baseURL": "<assignment.modelsUrl>" },
      "models": { "<assignment.model>": { "name": "<assignment.model>" } }
    }
  },
  "mcp": { "servers": { "workspace": { "type": "remote", "url": "<assignment.mcpUrl>", "codemode": false } } }
}
```

- The provider id is `cubic-router` (`PROVIDER_ID` in `opencode-server.ts`), not `ai-router`: `ai-router` is a
  provider in opencode's built-in catalogue (`api.ai-router.dev`), and in a task's location the catalogue's entry won
  over ours. `cubic-router` is not in the catalogue (`models.json` of opencode's cache).
- The model's key is the runner's model, `<provider>/<model>`; opencode accepts slashes in a model id. The session
  names it as `{ providerID: "cubic-router", id: "<provider>/<model>" }`. No key is sent: the router's `/v1` takes
  none.
- When the file changed, the worker calls `POST /api/location/reload?location[directory]=<dir>`.
- An MCP server's tools are named `<server>_<tool>`: the workspace's `fixture__echo` is `workspace_fixture__echo`,
  and that name is also the permission action. The worker strips `workspace_` when it reports a call, so events and
  messages carry the names `/mcp/w` gives, as agent-core's do. MCP connects lazily, on the location's first use.

## A run

1. **Session.** Resume `harnessSession` when the assignment has one and `GET /api/session/<id>` finds it; otherwise
   `POST /api/session` with `{ location: { directory }, agent: "cubic-router", model }`. When resuming,
   `POST /api/session/<id>/agent` and `POST /api/session/<id>/model` set the run agent and the runner's model.
2. **System prompt.** The run agent's `system`, from the task's config, is the whole system prompt; see below.
3. **Pending questions.** When the last run ended `needs_you` on a question, the session still holds the form
   (`GET /api/session/<id>/form`). A question form (`metadata.kind: "question"`) is answered with the newest user
   message as the answer to each field (`POST …/form/<formId>/reply`, `{ answer: { q0: "<text>" } }`); opencode tells
   the model `User has answered your questions: …` and the turn goes on. Any other form is cancelled
   (`DELETE …/form/<formId>?message=<text>`), and the message is prompted.
4. **Prompt.** `POST /api/session/<id>/prompt` with `{ text }`: the newest user message, or the whole conversation
   replayed when there is no session (`promptOf`, shared with the `claude` harness). It answers as soon as the
   message is in the session's inbox; the turn runs after.
5. **Events.** The worker follows `GET /api/event` (SSE, every session on the server) from before the prompt, keeps
   the session's events, and maps them:

   | opencode event | Run event |
   | --- | --- |
   | `session.step.started` | `turn` |
   | `session.text.ended` | `output` (the whole text) |
   | `session.reasoning.ended` | `thinking` (not seen in the spike: the scripted model sends no reasoning) |
   | `session.tool.input.started` | (remembers the call's name) |
   | `session.tool.called` | `tool-call` (`id`, `name`, `text` = input as JSON) |
   | `session.tool.success` / `session.tool.failed` | `tool-result` (`ok` true / false, `text` = its text content) |
   | `session.inbox.delivered` of a steering input | `input` |
   | `session.retry.scheduled` | `notice` |

   The durable log (`/api/experimental/session/<id>/log?follow=true`) has the same session events, but not
   `permission.asked` or `form.created`, which the run needs; `/api/event` has both.
6. **End.**
   - `session.execution.succeeded` ends the run `idle`.
   - `form.created` for the session ends it `needs_you`, the question as the last assistant message.
   - `permission.asked` ends it `needs_you` too, naming the tool. With the permissions above it is not expected.
   - `session.execution.failed` ends it `failed` with opencode's error message.
   - `session.execution.interrupted` after a cancel ends it without a finish (the host says `cancelled`).
   Then the worker reads `GET /api/session/<id>/message?order=asc` and turns the messages after the run's prompt
   into OpenAI chat: an `assistant` message's text parts become `content`, its tool parts `tool_calls` followed by
   one `tool` message each; a `user` message other than the run's own prompt (steering) becomes a `user` message;
   `idle` and other kinds are left out. Usage is the sum of the run's `session.step.ended` tokens
   (`input + cache.read + cache.write` prompt, `output + reasoning` completion, `cache.read` cached).
   `harnessSession` is the session id.

**Messages from the app:** `input` → `POST …/prompt` with `delivery: "steer"` (it joins at the next step).
`cancel` → `POST …/interrupt`, then every item still in the inbox is removed (`DELETE …/inbox/<id>`): checked, a
queued message outlives an interrupt and is delivered with the next prompt otherwise. `release` → the task's kept
terminal is closed (see Attach).

## The system prompt

Decided (2026-12-09): opencode's own system prompt is replaced. A model call carries the run's `systemPrompt` as its
only system message, and none at all when the run has none. Checked in the scripted provider's requests:

- With no agent of ours, the system message is opencode's coding-agent prompt ("You are an AI agent running in
  OpenCode, a coding agent harness…"), then `# Your Model` (the `opencode.prompt.identity` plugin), the date and an
  `<env>` block (the `core/date` and `core/environment` instruction built-ins), then instruction entries such as
  `<context key="ai-router.system">…</context>` (how the first version of the spike sent the prompt).
- An agent's `system` replaces the coding-agent prompt, but the identity, date and environment blocks stay, and they
  have no config switch. An agent with `system: ""` gets the coding-agent prompt back. `plugins: ["-<id>"]` can
  remove a built-in plugin (the identity one), not the instruction built-ins.

So the harness has a small server plugin, `ai-router-worker/harness/opencode-plugin/server.ts`, with no
dependencies: opencode loads a plugin folder's `server` entry (Bun runs the `.ts` as is), and a default export of
`{ id, setup(api) }` gets a promise-based API, so `@opencode/plugin` is not needed. On every `context` hook of a
session on the run agent (its id comes in `options.agent`), it reads the agent's `system` and makes it the whole
system prompt, or empties it. Built-in plugins run before configured ones, so it sees their blocks already in place.
Compaction keeps opencode's own prompt. Tools are untouched.

Checked: the requests of a first run, a resumed run, and both with `systemPrompt: null` (`opencode.test.ts`) carry
exactly `['Be brief.']`, or no system message, and no `OpenCode`, `# Your Model` or `<env>` anywhere.

## The question tool

Decided (2026-12-09): it stays. It is the one built-in tool allowed, and its form is how a run ends `needs_you` with
a question (above). It appears in every request's `tools` beside the workspace's.

## The process

One `opencode serve` per worker, started at the first `opencode` run, not at boot. A random password
(`randomBytes`) per start. If it exits, the runs on it end without a finish and the next run starts it again. The
worker stops it (SIGTERM, then SIGKILL after the grace) when it stops.

## Attach

`opencode --server <url> --session <id>` with `OPENCODE_PASSWORD` in its environment draws the session in the TUI
(checked in a pty; a wrong password exits with "rejected the password"). The worker opens it in node-pty at the first
resize or keys the app sends for a running `opencode` run (someone attached), in the task's folder, and wires it to
the same terminal doors as `claude`: output to `postTerminal`, keys and resizes from the channel, `postTerminalClosed`
when it exits. It is a second client of the session; the run does not depend on it, and a person can type into it.
Decided (2026-12-09): it stays open between runs, as a `claude` terminal does. The worker holds one terminal per
task: when the run ends it is kept, so a person can keep reading and typing, and the task's next run takes it over
(its output goes to the new run's id; the TUI already follows the session, so nothing is typed into it). It is closed
when the app releases the task's run, after `idleCloseMs` with no run in it (keys restart the wait), when more than
`maxKeptSessions` are kept (the one kept longest goes), when the task's next run is in another session, and when the
server or the worker stops; each close is told to the app. The settings are claude's (`KeptTerminalSettings`), read
from `WORKER_OPENCODE_IDLE_CLOSE_MS` and `WORKER_OPENCODE_MAX_KEPT_SESSIONS`, with the same defaults (1 hour, 4). A
terminal is opened only by someone attaching while a run goes; a finished run with none gets none. So the Machines
page offers Attach on an `opencode` run while it runs, before `Run.terminalOpen` is true, and on one whose terminal is
kept open; the dialog's first resize opens the TUI.

## Offering it

`opencode` is offered in the hello when `opencode` is on `PATH` and `WORKER_ENABLE_OPENCODE` is not `0`, with models
`[]` (any), like agent-core. Without node-pty it still runs; only Attach is missing. A runner on `opencode` names its
model `<provider>/<model>`, checked like an agent-core one. Its session lives in the worker's `<root>/.opencode`, so the
claim's session affinity (`SESSION_HARNESSES` in `server/tasks/claim.ts`) covers it as it does `claude`.

## Corrections to the plan

| The plan said | It is |
| --- | --- |
| `opencode serve --standalone` | `serve` has no `--standalone`; that is a flag of the TUI. `opencode serve` is already a private server. |
| OpenAPI at `/docs/openapi.json` | `/openapi.json` |
| Provider `ai-router` | Collides with a built-in catalogue provider: `cubic-router` |
| The MCP server added through the plugin's `ctx.mcp` | A per-task `opencode.jsonc` in the session's folder does it |
| Per-run system prompt through a plugin's session hook | The run agent's `system` in the task's config, and a plugin `context` hook so it is the only system prompt (instruction entries only append to opencode's) |
| `needs_you` through a plugin | `form.created` (the question tool, MCP elicitation) and `permission.asked` on `/api/event` |
| Follow the durable log | `/api/event`, since the log lacks permissions and forms |
| `codemode: false` top level | It is per MCP server |
| Built-in tools denied "by default" | They are allowed by default; the global `permissions` deny them, and opencode then leaves them out of the request |

## The plugin

**One, for the system prompt only** (above), with no dependency: `@opencode/plugin` was not added. Everything else
the plan gave the plugin is covered by HTTP and config: the workspace's MCP server by the task's `opencode.jsonc`, and
`needs_you` by the event stream.

## Tests

- `tests/ai-router-worker/opencode-messages.test.ts`: the mapping of messages, events, usage and the task config, with
  no binary.
- `tests/ai-router-worker/opencode.test.ts`: the worker against the fake app and the real binary: idle with only the
  question tool offered and the run's system prompt alone, none when the run has none, resume with only the new message, replay into a new session,
  `needs_you` on a question and the next run answering it, steering, cancel, and Attach: the TUI kept open after a
  run and taken over by the next one, closed on release, after `idleCloseMs`, and over `maxKeptSessions`. About 40 s.
- `tests/e2e/opencode.test.ts`: the app, the worker program, a scripted provider and the stdio MCP fixture: a tool call
  through `/mcp/w`, `idle`, and the second run in the same session. Cancel and `needs_you` are left to the worker test,
  since the scripted provider answers at once and has no question.
- Both binary tests skip when `opencode` is not on `PATH`, so CI (which has none) runs only the first.

## Not checked

- MCP elicitation from a workspace tool: opencode advertises `elicitation: { form, url }` in `initialize`, and a form
  is what the question tool makes, so it should end a run `needs_you` the same way. Not run.
- A real model through the router's `/v1`; only the scripted provider.
- How opencode compacts a long session (compaction keeps opencode's own prompt).

## What replacing agent-core would lose

The decision (2026-12-09) is that agent-core stays. Kept for later:

- **Statelessness.** agent-core gets the conversation from the app on every run, so any worker can take the next
  run. opencode keeps the session on one worker's disk, which ties a task to that worker through the affinity in
  `claim.ts`. Replaying works, but costs tokens and loses opencode's own compaction state.
- **A small, known runtime.** agent-core is a forked Node child, with nothing to install and the same everywhere.
  opencode is a native binary per platform, with a background server to supervise, a fast-moving 2.x API, and
  experimental routes (instruction entries are `/api/experimental/…`).
- **Exact control over behaviour.** agent-core sends only our system prompt and the workspace's tools. opencode adds
  its own coding-agent system prompt, environment block and the `question` tool; the built-in tools have to be denied
  in config, and its prompt replaced by a plugin hook on an API that may move.
- **Exact events.** Our run events *are* agent-core's. With opencode they are a mapping (table above): streamed
  deltas are not passed on, only whole texts, and the `usage` event carries totals only.
- **Fast, deterministic tests.** The agent-core tests run without an external binary. The opencode ones are slower
  and skip on machines without it.

**What stays either way:** `@cubicecho/agent-core` is also imported by the server and the protocol
(`protocol/worker.ts`, `server/agents/follow.ts`, `server/agents/answer.ts`, `server/agent-tools/mcp-task.ts`) for
the run event and message types.

**Gained:** a mature coding agent (sessions, compaction, steering, permission prompts, a TUI to attach) and one fewer
loop to maintain; with a key on a router Provider, Claude through the same path as every other model.
