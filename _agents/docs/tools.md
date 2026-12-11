# A workspace's tools: `/mcp/w/<workspace>`

Each workspace has one MCP endpoint that offers the tools, prompts and resources of the servers the workspace allows,
and nothing else. The agents' tools are on root `/mcp`, and on a workspace's endpoint too once it switches the
built-in `agents` server on (below). Point any MCP client at it. There is no auth: use it only on a network
you trust.

```sh
claude mcp add --transport http ai-router-default http://<host>:3000/mcp/w/default
```

## The endpoint

- **URL:** `/mcp/w/<workspace>`, where `<workspace>` is the workspace's slug. An unknown slug is answered `404`.
- **Transport:** Streamable HTTP. It serves both protocol eras on the one URL: a client on the 2026-07-28 revision
  (per request, `server/discover` for liveness) and a 2025-era client (the `initialize` handshake, then a session
  named by `Mcp-Session-Id`). A 2025-era client's session belongs to the workspace it was opened through: the same id
  on another workspace's URL is answered `404`, as an unknown one is. Sessions live in memory, close after 30 minutes
  with nothing in flight, and are gone after a restart, when the client initializes again. A 2025-era client cancels a
  call with `notifications/cancelled`; a 2026-07-28 client by ending its request.
- **Methods:** `tools/list` and `tools/call`; `prompts/list` and `prompts/get`; `resources/list`,
  `resources/templates/list` and `resources/read`; `completion/complete`. A 2025-era client also has
  `resources/subscribe` and `resources/unsubscribe`, and `logging/setLevel`; a 2026-07-28 client has
  `subscriptions/listen`. See [Notifications](#notifications).
- **Capabilities:** `tools` always. `prompts`, `resources`, `completions` and `logging` only when one of the
  workspace's servers that is connected declared them; without them the methods answer "method not found". Every list
  says it changes (`listChanged`); `resources.subscribe` only when one of those servers takes subscriptions.

## Instructions

The endpoint's `instructions` (in the 2025-era `initialize` answer, and in `server/discover` on 2026-07-28) are the
workspace's servers' own, merged into one document: a short preamble saying every name carries its server's
`<server>__` prefix, then a `## <server>` section for each connected server that gave instructions, ordered by name,
its text as the server sent it. A server that isn't connected, or gave none, has no section; a workspace whose
servers gave none has no instructions. A server isolated by handle always has a section, ending with a paragraph on
opening a session (below).

## Tool names

Every tool is a server's, named `<server>__<tool>`, such as `github__create_issue`, for each server listed in the
workspace's servers.

A name is cut to 64 characters, and any character outside `A-Z a-z 0-9 _ -` becomes `_`, so a long or odd tool name
may not split back at the first `__`. A call goes to the server that offers the name; a server the workspace doesn't
allow is never reached, even by a name a client remembers.

A server that fails to start or connect is left out of the list until it works again; its error is in the app's log.

## Loader mode

A workspace's tool mode says how its endpoint offers its tools. In `list` mode, the default, it lists every tool as
above. In `loader` mode it lists three tools, whatever the workspace holds, and every tool above is reached through
them:

- **`search_tools(query, limit?, detail?)`** ranks the workspace's tools against what a task is about (MiniSearch, as the
  skills server ranks skills: BM25+ over each tool's name, description and parameters, its name counting most, with
  prefix and typo-tolerant matching) and answers the best, best first, as
  `name: description` lines: 8 unless `limit` says, 20 at most. When the best clearly beats the second (twice its
  score), or is the only match, its definition comes too, so no `load_tools` is needed. That is `detail: summary`, the
  default; `detail: name` answers names only, the cheapest look over many matches, and `detail: full` every match's
  definition. A query that shares no word with any tool answers that nothing matched. Its description ends with an
  overview of the workspace's servers, each with its tool count and first four tools' full names (40 servers at most, the
  rest counted), so a client sees what there is to search for before it searches.
- **`load_tools(names)`** answers the definitions (name, description, input schema) of up to 20 tools, and names the
  ones that are no tool. It and `call_tool` take a tool's bare name too (`refund_invoice` for
  `billing__refund_invoice`) when only one server has a tool by it.
- **`call_tool(name, arguments)`** calls a tool by its `<server>__<tool>` name, as a call in `list` mode would. It is
  recorded in the server's activity as the tool it calls. A tool called by its own name in `loader` mode is refused,
  pointing at `search_tools`.

Its instructions start with a paragraph telling the client to search first at the start of every task, ahead of the
servers' own. The three tools carry `_meta: { "anthropic/alwaysLoad": true }`, so Claude Code keeps them in context
instead of deferring them behind its own tool search, which would cost a round trip before every `call_tool`. Prompts, resources and the rest are the same in both modes. Loader mode is for a client that sends every
listed schema with every request (a local model on OpenCode, an agent loop of your own): its tool list stays three
tools long however many servers the workspace has. Claude Code already defers MCP tools behind its own tool search.

Set it with `updateWorkspaces(set: { toolMode: loader }, where: ...)`. A client sees the new list on its next
request.

### The prompt hook

`ai-router-worker/tools-hook.ts` is a Claude Code `UserPromptSubmit` hook for a loader endpoint: it calls
`search_tools` with the prompt and puts the matches in the session's context before the model's first turn, so the
model can call `call_tool` straight away, with no search. `--mode load` (the default) gives the matches' definitions,
`--mode list` their names and descriptions; `--limit` sets how many (5). It fails open: an endpoint that is down,
slower than `--timeout` (3000 ms), or not in loader mode adds nothing.

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node <repo>/ai-router-worker/tools-hook.ts --url http://<host>:3000/mcp/w/default" }] }
    ]
  }
}
```

## A server's questions

A server may ask its client something in the middle of a tool call (`elicitation/create`, form mode). The door puts
the question to the client whose call caused it, and gives the server that client's answer:

- **A 2026-07-28 client** is answered `input_required`: the question is in `inputRequests`, under a key of the door's,
  with a `requestState`. The call keeps running in the app, waiting. The client's retry of the same tool, with the
  answer under that key and the `requestState` echoed, carries the answer to the server and is answered with what the
  call does next: its result, or its next question. An SDK client that has an elicitation handler does this for
  itself. A `requestState` is random, used once, and good only through the workspace and for the tool it was given
  for: anything else is a tool error saying no call is waiting, as is a retry after the call was stopped.
- **A 2025-era client** is sent `elicitation/create` on the stream of the request that made the call, and its answer
  goes to the server.
- The question waits at most `TOOLS_DEFAULTS.questionWaitMs` (10 minutes) for an answer; the call's own
  `callTimeoutMs` stops while it waits. Past it the server is answered `cancel`, and a call waiting on a 2026-07-28
  client's retry is stopped. A 2026-07-28 client that ends its request while the call runs stops it.
- A client that didn't declare form elicitation is never asked: its server's question is answered `decline`. So is a
  question in another mode than `form`.
- A question is put to a call only when the pool can tell which call it came from, which it does by elimination: when
  two calls run on one instance of a server at once, a question from it is declined. A server isolated by handle
  (below) has an instance per handle, so its questions always reach their call's client.
- The door's connections to the servers are shared by every client, so they declare form elicitation whatever the
  calling client declared; the door declines for a client that can't answer.
- Prompts and resource reads don't pass questions on.

## Notifications

A workspace's clients are told what changes without asking, and only its own clients: each workspace is served by a
handler of its own, so nothing reaches a client of another workspace.

- **Lists.** When one of the workspace's servers says its tools, prompts or resources changed, the workspace's
  clients get the same `notifications/<list>/list_changed`. A server's tools are re-listed by the pool first, so a
  client's `tools/list` after the notification already has them. They also get all three when the workspace's servers
  change: a server switched on or off for the workspace, or a server of it changed or deleted (through GraphQL,
  once the write commits). A new server is in no workspace, so creating one tells nobody.
- **Resource updates.** A client subscribes to a resource by its namespaced URI (`<server>__<uri>`). The door
  subscribes to the server once for every client that wants that URI, and unsubscribes when the last one lets go:
  unsubscribing, closing its session or its listen stream. A server's `notifications/resources/updated` reaches each
  subscribed client with the URI namespaced again. A URI no server of the workspace is in front of is refused with
  invalid params. A server reached again after its connection dropped is subscribed again.
- **Log lines.** A server's `notifications/message` reaches the workspace's 2025-era clients, its `logger` named by
  the server: `<server>` alone, or `<server>__<logger>` when the server named one. A client's `logging/setLevel` is
  kept for it, and it hears only lines at or above it; the level is also sent to each of the workspace's servers on
  the 2025 protocol that declared `logging`. A server is shared by every workspace, so it is sent the most verbose
  level any client wants of it; once every client is gone it keeps the last one.

How each era hears:

- **A 2025-era client** hears in its session, on the GET stream it opens: list changes, the log lines at its level,
  and the updates of the resources it subscribed to with `resources/subscribe`. A notification sent before that stream
  is open is lost.
- **A 2026-07-28 client** has no session: it opens a `subscriptions/listen` stream and names what it wants in the
  filter (`toolsListChanged`, `promptsListChanged`, `resourcesListChanged`, `resourceSubscriptions` with namespaced
  URIs). The door holds the stream's subscriptions for as long as it is open. It hears no log lines, as there is no
  `logging/setLevel` on that revision; a client that holds no stream learns of a change by listing again.
- **Downstream,** the door subscribes a 2025-era server with `resources/subscribe` and a 2026-07-28 one with a listen
  stream of its own for the URI. A 2026-07-28 server is never sent a level, and agent-mcp-pool doesn't ask it for
  logs per request yet (agent-mcp-pool#148), so its lines reach clients only when it sends them unasked.
- Notifications of a session handle's instance: its log lines count as its server's; its list changes and updates
  don't, since the lists and subscriptions are the shared instance's.

## Prompt names and resource URIs

They carry their server the same way, but are never cut or changed: a prompt is `<server>__<prompt>`
(`github__review`), and a resource's URI is `<server>__<uri>` (`files__file:///notes.md`), as is a template's
`uriTemplate`, so a URI expanded from it reads back from the same server. A get or read goes to the workspace's server
whose name is in front (the longest, if two match); a name no server of the workspace is in front of is refused with
invalid params, so another workspace's server is never reached.

What reads back is namespaced too: the `uri` of each of `resources/read`'s contents, and in a `tools/call` result the
`uri` of every `resource_link` and embedded `resource`, so a client can read a link straight back through the door.
A tool's `structuredContent` is left as the server gave it.

A server whose listing fails is left out of that listing; its error is in the app's log.

## Completions

`completion/complete` takes a ref as the door names it: `ref/prompt` with `<server>__<prompt>`, or `ref/resource`
with a template's namespaced `uriTemplate` (`files__file:///{path}`). It goes to that server with the prompt's name or
the template's URI as the server knows it, and the server's answer comes back as it gave it. A server that didn't
declare `completions` suggests nothing; a ref no server of the workspace is in front of is refused with invalid
params.

## What a server can be

A server is set up once on the Servers page (or `createServer` over GraphQL) and allowed per workspace.

| `kind` | Reached by | Its secrets |
| --- | --- | --- |
| `url` | MCP over Streamable HTTP at `url` | `headers`, sent on every request (`setServerHeaders`) |
| `command` | The app runs `command` with `args` as a child and speaks MCP over its stdio | `env` (`setServerEnv`) |
| `builtin` | Served by the app in-process: the `agents` server, never dialled | none |

- Secrets are sealed in the database and opened only to dial the server.
- A command's child gets a short base environment (`PATH`, `HOME` and the like), then its own `env`. It sees none of
  the app's other variables.
- On shutdown the app ends the endpoint's open exchanges, then closes every server's connection and child.
- A server is started the first time a workspace's `/mcp/w/<workspace>` needs it, then shared by every workspace and
  request, except a workspace that overrides it (below). A child that crashes is restarted on a later request. Changing a server's row (its url, headers,
  command, args or env) restarts it; deleting it stops it.
- A server is on (`enabled`) when made. Turned off (the switch on its row of the Servers page, or `updateServer` with
  `enabled: false`), it is left out of every workspace's `/mcp/w/<workspace>`: its tools, prompts, resources,
  instructions and completions, as if it were not linked, though its links stay. Its instance and its session handles
  are closed as the write lands, its runtime reads `stopped`, and `restartServer` and its tries are refused with
  `CONFLICT` ("<name> is turned off"); `testServer` still tests it as saved. Turned on again, the next request that
  needs it starts it. A workspace's Servers card is the on and off per workspace: it says which servers are turned off
  for every workspace.
- A `command` server's child is stopped once it has gone unused for `TOOLS_DEFAULTS.commandIdleMs` (5 minutes), and
  the next request that needs it starts it again; its tools are still listed while it is stopped. The clock runs from
  the start of the last call and also waits out `callTimeoutMs`, so a call still running is never cut off: a quiet
  child stops between 5 and 10 minutes after its last use. A `url` server is never stopped.
- A server kept warm (`keepWarm`, the Servers page's "Keep warm") is started when the app starts, and again whenever
  its row or its links change, instead of on a workspace's first request, so no request waits on its start; a
  `command` one is never stopped for idleness. Each instance its links use is started (the server's own, and a
  workspace's own when a link overrides its settings); one isolated by `handle` is not, as its clients each open
  their own. One that fails to start stays down until a request tries it again.
- A server's `isolation` says whether its clients share one instance (`none`, the default) or each opens its own by
  session handle (`handle`, below). It is set on the Servers page (Instances) or with `createServer` and
  `updateServer`.
- `testServer(id)` over GraphQL connects to the server as saved, lists its tools and hangs up: `{ ok, tools, error }`.
- `Server.runtime` over GraphQL says what the server is doing in the pool now, computed and never stored: `state`
  (`stopped`, `starting`, `running`, `error`), a command's `pid` and `startedAt` while it runs, `lastError` (the end
  of the child's stderr or of why connecting failed, at most `TOOLS_DEFAULTS.runtimeErrorChars`), `toolCount`, `callCount` and
  `lastCallAt` since the app started (calls on its session handles' instances included), and `handles`, the session
  handles open on it. A `url` server has no pid; a command stopped for idleness, or
  never needed yet, reads `stopped`.
- `restartServer(id)` closes the server's connection and child in the pool, with its session handles and theirs and its workspaces' own instances (below), and clears its `lastError`; the next
  request that needs it starts it afresh. It answers the runtime after the close, `stopped`. The Servers page shows each server's state as a badge,
  its pid, start, counts and last error, asking again every few seconds, with Restart beside Test.

## The built-in `agents` server

Every start makes one server of kind `builtin`, called `agents`, when there is none: ai-router's own `list_agents`
and `run_agent` ([mcp.md](mcp.md)), the same code root `/mcp` serves. It has no URL, command, env or headers.

- **Off until switched on**, per workspace, as any server: the workspace's Servers card, or `createWorkspaceServer`.
  Once on, the workspace's endpoint offers `agents__list_agents` and `agents__run_agent`, called in-process (never
  through the pool), and its instructions gain an `## agents` section on run_agent's flow: start, then check, steer
  or stop by the task id.
- **The endpoint takes MCP tasks while it is on.** It declares root `/mcp`'s Tasks extension
  (`io.modelcontextprotocol/tasks`, [mcp.md](mcp.md)), so a client that declared it gets a task handle from
  `agents__run_agent` and follows it with `tasks/get`, `tasks/update` and `tasks/cancel`. A client that didn't gets
  the task id at once, as before. A workspace without the server declares no extension.
- **It can't be added, edited or deleted, only turned on or off.** GraphQL refuses a write that reaches it
  (`createServer` of kind `builtin`, `updateServer` of it or into it other than its `enabled` alone, `deleteServer`,
  `setServerEnv`, `setServerHeaders`) with `BAD_USER_INPUT`, as it does `restartServer` and the tries below. Turned
  off, it is left out of every workspace, as any server is, and the rule below no longer holds for its workspaces.
  `testServer` answers its two tools. Its `runtime` is `running` while it is on and `stopped` while off, with no pid
  or `startedAt`; its calls count as any server's.
- **A workspace that has it on starts agents and runs none.** `run_agent` refuses that workspace's agents, a start or
  a message to one of its tasks, with `isError`, and `list_agents` leaves them out, so a run, which gets its own
  workspace's tools, never sees `run_agent`. A check or a stop still works.
- The Servers page shows it read-only with a "Built in" badge, its on/off switch and Test; its page has no tries.
- A server already called `agents` keeps its name, and the built-in one is not made until it is renamed (the start
  logs it).

## A workspace's overrides of a server

A workspace's link to a server (`workspace_servers`) can override the server's config for that workspace alone:

| Override | Applied | Written by |
| --- | --- | --- |
| `env` | over the server's, name by name: a name both set takes the workspace's value | `setWorkspaceServerEnv(workspaceId, serverId, env)` |
| `headers` | over the server's, name by name | `setWorkspaceServerHeaders(workspaceId, serverId, headers)` |
| `args` | in place of the server's, when set | `setWorkspaceServerOverrides(workspaceId, serverId, args, url)` |
| `url` | in place of the server's, when set (http or https) | `setWorkspaceServerOverrides` |

- `env` and `headers` are sealed as a server's are, written the same way (a new value or `keep` per name; a name
  left out goes), and served only as `WorkspaceServer.envNames` and `headerNames`. `args` and `url` are plain; null
  keeps the server's.
- A link with any override runs an instance of its own in the pool, under the key `<serverId>:w:<workspaceId>`, so
  what one workspace overrides never reaches another. A link with none shares the server's instance.
- The workspace's tools keep the server's name, `<server>__<tool>`, whichever instance they run on. Its prompts,
  resources, instructions and session handles come from its own instance too.
- Changing the server or the link's overrides restarts that instance on the next request; unlinking the server
  closes it. `Server.runtime` counts calls on a link's own instance and its session handles under the server, and
  `restartServer` closes the link's instance too. Trying a server (below) uses the server's own config.
- A server turned off (`enabled: false`) stays out of a workspace whatever its link overrides, and the built-in
  `agents` server takes no overrides: the three mutations refuse it with `BAD_USER_INPUT`.
- A call on a link's own instance is recorded in the server's activity, as a call on the shared instance is.
- The workspace's Servers card has an Overrides button beside each server it uses: the url or arguments, the stored
  headers or variables kept, replaced or removed one at a time, and new ones added.

## Trying a server

GraphQL lists what a server offers and tries one thing at a time on it, through
the tools door's pool (`server/tools/server-trials.ts`), never a second connection:

- The built-in `agents` server has no tries: call its tools through a workspace's endpoint.
- `serverCapabilities(id)` lists its tools (name, title, description, `inputSchema` as JSON), resources, resource
  templates and prompts (with their arguments) from its shared instance, starting it when it is stopped. A server
  that can't be reached answers empty lists and `error`.
- `callServerTool(id, name, arguments)`, `readServerResource(id, uri)` and `getServerPrompt(id, name, arguments)`
  each answer `{ result, durationMs, error }`: the MCP result as JSON, how long it took, and why it failed. A server's
  refusal, a timeout or a connection that won't open is `error`, never a GraphQL error; a tool's own `isError` result
  is a `result`. Arguments of the wrong shape (a tool's not an object, a prompt's not strings) are `BAD_USER_INPUT`.
- A tool call counts in the server's `callCount` and `lastCallAt`, as a call through `/mcp/w` does.
- A server isolated by `handle` runs each try on an instance of its own, opened for the try and closed after it, so
  a try never sees or changes a session's state, nor counts as an open handle. The listing still reads the shared
  instance.
- The Servers page's Try opens the server's page, `/settings/servers/<id>`: a tab each for Tools, Resources and
  Prompts. Pick one and fill its form, built from the tool's input schema (a text box, number box, switch or pick for
  a string, number, integer, boolean or `enum`; JSON in a box for anything else, or for the whole arguments when the
  schema has no `properties`), a prompt's arguments or a template's `{variables}`; Run shows the result as JSON with
  its duration, and an error in place.

## A server's activity

Each server keeps an activity log of its newest calls (`server/tools/activity-log.ts`), in memory only, so a restart
loses it. It records every `tools/call`, `resources/read`, `prompts/get` and `completion/complete` a workspace's door
sends the server, and every try from its page (`server/tools/recorded-calls.ts`, around the door's offer and the
trials). Listing what a server offers is not recorded, nor a name no server of the workspace is in front of.

- An entry holds when, via (`workspace`, with the workspace's slug, or `try`), the method, the target (the tool's or
  prompt's name or the resource's URI as the server knows it), whether it worked (a tool's `isError` result is a
  failure), the duration, what the server was asked, and its result or error. A run's agent reaches the door as any
  other client does, so its calls are `workspace`.
- Each value is a copy capped at `TOOLS_DEFAULTS.activityValueChars` (8000) characters of JSON; a longer one is kept
  as its JSON cut short, as a string. Only what the call carried is kept, never the server's row, so its sealed env and
  headers are never in it.
- A server keeps its newest `TOOLS_DEFAULTS.activityEntries` (200); the oldest goes first. A call on a session
  handle's instance or a try's own instance counts as its server's.
- `Server.activity(limit, method, ok)` reads it newest first; a method it doesn't record is `BAD_USER_INPUT`.
  `clearServerActivity(id)` forgets it and answers how many entries there were.
- The server's page has an Activity tab: the calls, filtered by method and outcome and asked for again every few
  seconds; pick one to see its request and response as JSON. Clear asks first, then says how many it cleared.

## Session handles

Some servers keep state per client: playwright-mcp keeps one browser page per connection. Shared, two clients would
drive the same page. A server whose `isolation` is `handle` gives each client an instance of its own instead:

- Its tools are listed with two more: `<server>__open_session` and `<server>__close_session`. Every other tool of it
  takes a required `session_handle` argument. The list is the same whether sessions are open or not.
- `open_session` starts a new instance of the server (a child, or a connection to a url server) for that handle
  alone, and answers the handle in its text and as `structuredContent.session_handle`.
- A call with a handle runs on the handle's instance, with `session_handle` taken off the arguments. Calls with the
  same handle share state; calls with different handles never do. A call without one, or with a handle that is
  unknown, expired, closed, or opened through another workspace, is a tool error telling the model to open a session;
  the answer is the same for each, so a handle can't be probed.
- A handle is random (24 bytes) and belongs to the workspace it was opened through. It is closed, with its instance,
  by `close_session`, after `TOOLS_DEFAULTS.handleIdleMs` (30 minutes) without a call, when the server's row changes
  or is deleted or its isolation goes back to `none`, when it is turned off, by `restartServer`, and at shutdown. Handles live in memory, so a restart closes
  them all.
- At most `TOOLS_DEFAULTS.maxHandlesPerServer` (16) handles are open on one server across every workspace; another
  `open_session` is refused until one closes.
- The tool list, prompts, resources and completions still come from the server's shared instance; only tool calls go
  to a handle's.
- A tool of the server named `open_session` or `close_session`, or one that already takes `session_handle`, is left
  out, with a line in the app's log.
