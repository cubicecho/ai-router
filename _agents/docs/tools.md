# A workspace's tools: `/mcp/w/<workspace>`

Each workspace has one MCP endpoint that offers the tools of the servers the workspace allows, and nothing else (the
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
- **Methods:** `tools/list` and `tools/call`. No prompts or resources yet.

## Tool names

Every tool is a server's, named `<server>__<tool>`, such as `github__create_issue`, for each server listed in the
workspace's servers.

A name is cut to 64 characters, and any character outside `A-Z a-z 0-9 _ -` becomes `_`, so a long or odd tool name
may not split back at the first `__`. A call goes to the server that offers the name; a server the workspace doesn't
allow is never reached, even by a name a client remembers.

A server that fails to start or connect is left out of the list until it works again; its error is in the app's log.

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
- A server is started the first time a workspace's `/mcp/w/<workspace>` needs it, then kept running and shared by every workspace and
  request. A child that crashes is restarted on a later request. Changing a server's row (its url, headers,
  command, args or env) restarts it; deleting it stops it.
- `testServer(id)` over GraphQL connects to the server as saved, lists its tools and hangs up: `{ ok, tools, error }`.
