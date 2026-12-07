# Domain model

ai-router is a **UI only**. It owns no data: everything it shows and changes lives in three services deployed
elsewhere, and it reaches them through a small server of its own that keeps their credentials.

## Purpose

One place for a person to run the agents, models and tools a network's apps use, without each service needing a UI
of its own, and without the browser ever holding a service's address or credential.

## Concepts

| Concept | What it is | Owner |
| --- | --- | --- |
| **Upstream** | One of the three services: `agent-router`, `llm-router`, `mcp-router`. The list is fixed in code (`server/upstreams.ts`, `web/lib/upstreams.ts`); a deployment only says where each runs and gives its credential. | code |
| **Area** | The UI's part for one upstream, named for what it serves: Agents (agent-router), Models (llm-router), Tools (mcp-router). Its pages are under `/<upstream>/…` and its sidebar section names both. | code |
| **Committed schema** | `schemas/<upstream>.graphql`, a snapshot of the upstream's GraphQL schema, refreshed by `npm run schemas:pull` and committed. Codegen types the UI from it, and a test validates every operation against it. | this repo |
| **Operation** | A named GraphQL query, mutation or subscription in `web/graphql/<upstream>/`. The UI sends only its name and variables; the server sends the document it read from the same file. | this repo |
| **Credential** | What the server sends an upstream: agent-router's admin token (Bearer), mcp-router's API key made with "can manage" (`x-api-key`), llm-router's token when it has auth. Read from the environment, never shown. | the deployment |
| **Person** | Who is using the UI: signed in through the OIDC provider, or "Local network" under `SECURE_LOCAL_NET`. Every person acts with every credential. | the provider |
| **Session** | A signed cookie (`ai_router_session`), HS256 with `SESSION_SECRET`. No database: signing out clears it, and changing the secret ends every session. | the server |

Each upstream keeps its own concepts and words (agent-router's workspaces, llm-router's workspaces and mcp-router's
workspaces are three different things). The UI shows each in its own area and never joins them.

## Actors

- **A person** signs in and works in the areas.
- **The server** (`server/`) answers sign-in, forwards operations, reports each upstream's state, and serves the
  built UI.
- **An upstream** answers its operations with its own permissions, as the credential allows.

## Flow

1. The browser asks `/auth/session`. With no person, the UI shows sign-in, which is a full-page visit to
   `/auth/login`, the provider, and back to `/auth/callback`.
2. A page sends `POST /api/<upstream>/graphql` with `{ operationName, variables }`.
3. The server checks the person, looks the operation up in that upstream's catalogue, and posts the document with
   the upstream's credential. Nothing else from the browser's request goes on.
4. The answer is relayed as it came. A subscription is streamed through as server-sent events.

## Invariants

- **The browser never sees an upstream's address or credential.** `/api/upstreams` says only whether each is set
  up, holds a credential, and answers.
- **Only the UI's own operations reach an upstream.** A name the catalogue lacks is refused with
  `UNKNOWN_OPERATION`, before any call. A query text from the browser is never read.
- **Nothing reaches `/api` without a person.** Refused with 401 and `UNAUTHENTICATED`.
- **An upstream that isn't set up is a page saying so,** and its operations answer 503 `UPSTREAM_UNSET`. One that
  can't be reached answers 502 `UPSTREAM_FAILED`, or 504 past the time limit; its pages say what failed where they
  load. The failure itself is logged here, and the browser gets a fixed message.
- **Every error is GraphQL's error format,** never Express's HTML: a body that isn't JSON or is too large is 400 or
  413 `BAD_REQUEST`, and anything else 500 `INTERNAL_SERVER_ERROR`, logged here.
- **Sign-in is whoever the provider allows.** No allow list here.
- **The server stores nothing.** No database, no volume.
- **Operation and fragment names are unique per upstream,** and every operation is named. Boot stops when a name
  is used twice or an upstream's folder under `web/graphql` is missing.

## Glossary

- **Door:** `POST /api/<upstream>/graphql`, the browser's one way to an upstream.
- **Catalogue:** each upstream's operations by name, read at boot (`server/operations.ts`).
