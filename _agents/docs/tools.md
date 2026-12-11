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
  (per request, `server/discover` for liveness) and a 2025-era client (the `initialize` handshake, served without
  sessions). A 2025-era client can't be asked questions mid-call and its `notifications/cancelled` does not stop a
  running call; a 2026-07-28 client cancels by ending its request.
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
servers gave none has no instructions.

## Tool names

Every tool is a server's, named `<server>__<tool>`, such as `github__create_issue`, for each server listed in the
workspace's servers.

A name is cut to 64 characters, and any character outside `A-Z a-z 0-9 _ -` becomes `_`, so a long or odd tool name
may not split back at the first `__`. A call goes to the server that offers the name; a server the workspace doesn't
allow is never reached, even by a name a client remembers.

A server that fails to start or connect is left out of the list until it works again; its error is in the app's log.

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
  request. A child that crashes is restarted on a later request. Changing a server's row (its url, headers,
  command, args or env) restarts it; deleting it stops it.
- A `command` server's child is stopped once it has gone unused for `TOOLS_DEFAULTS.commandIdleMs` (5 minutes), and
  the next request that needs it starts it again; its tools are still listed while it is stopped. The clock runs from
  the start of the last call and also waits out `callTimeoutMs`, so a call still running is never cut off: a quiet
  child stops between 5 and 10 minutes after its last use. A `url` server is never stopped.
- `testServer(id)` over GraphQL connects to the server as saved, lists its tools and hangs up: `{ ok, tools, error }`.
- `Server.runtime` over GraphQL says what the server is doing in the pool now, computed and never stored: `state`
  (`stopped`, `starting`, `running`, `error`), a command's `pid` and `startedAt` while it runs, `lastError` (the end
  of the child's stderr or of why connecting failed, at most `TOOLS_DEFAULTS.runtimeErrorChars`), `toolCount`, and
  `callCount` and `lastCallAt` since the app started. A `url` server has no pid; a command stopped for idleness, or
  never needed yet, reads `stopped`.
- `restartServer(id)` closes the server's connection and child in the pool and clears its `lastError`; the next
  request that needs it starts it afresh. It answers the runtime after the close, `stopped`. The Servers page shows each server's state as a badge,
  its pid, start, counts and last error, asking again every few seconds, with Restart beside Test.
