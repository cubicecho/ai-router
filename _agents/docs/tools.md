# A workspace's tools: `/mcp/w/<workspace>`

Each workspace has one MCP endpoint that offers the tools, prompts and resources of the servers the workspace allows,
and nothing else (the
tasks' and agents' tools are on root `/mcp`). Point any MCP client at it. There is no auth: use it only on a network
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
  `resources/templates/list` and `resources/read`; `completion/complete`. Not yet: subscriptions and list-changed
  notifications.
- **Capabilities:** `tools` always. `prompts`, `resources` and `completions` only when one of the workspace's servers
  that is connected declared them; without them the methods answer "method not found".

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

- Secrets are sealed in the database and opened only to dial the server.
- A command's child gets a short base environment (`PATH`, `HOME` and the like), then its own `env`. It sees none of
  the app's other variables.
- On shutdown the app ends the endpoint's open exchanges, then closes every server's connection and child.
- A server is started the first time a workspace's `/mcp/w/<workspace>` needs it, then shared by every workspace and
  request, except a workspace that overrides it (below). A child that crashes is restarted on a later request. Changing a server's row (its url, headers,
  command, args or env) restarts it; deleting it stops it.
- A `command` server's child is stopped once it has gone unused for `TOOLS_DEFAULTS.commandIdleMs` (5 minutes), and
  the next request that needs it starts it again; its tools are still listed while it is stopped. The clock runs from
  the start of the last call and also waits out `callTimeoutMs`, so a call still running is never cut off: a quiet
  child stops between 5 and 10 minutes after its last use. A `url` server is never stopped.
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
- The workspace's Servers card has an Overrides button beside each server it uses: the url or arguments, the stored
  headers or variables kept, replaced or removed one at a time, and new ones added.

## Trying a server

GraphQL lists what a server offers and tries one thing at a time on it, through
the tools door's pool (`server/tools/server-trials.ts`), never a second connection:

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
  or is deleted or its isolation goes back to `none`, by `restartServer`, and at shutdown. Handles live in memory, so a restart closes
  them all.
- At most `TOOLS_DEFAULTS.maxHandlesPerServer` (16) handles are open on one server across every workspace; another
  `open_session` is refused until one closes.
- The tool list, prompts, resources and completions still come from the server's shared instance; only tool calls go
  to a handle's.
- A tool of the server named `open_session` or `close_session`, or one that already takes `session_handle`, is left
  out, with a line in the app's log.
