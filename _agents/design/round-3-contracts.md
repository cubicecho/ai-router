# Round 3 contracts (the UI and Attach)

Three agents build these at the same time, in separate worktrees.

## Ownership

| Agent | Owns |
| --- | --- |
| UI 1: settings | `web/routes/{providers,servers,machines,space-settings}*`, `web/providers/`, `web/servers/`, `web/machines/`, `web/spaces/settings/` |
| UI 2: tasks | `web/routes/{space,task}*`, `web/tasks/`, `web/runs/`, `web/terminal/` |
| S: attach and end-to-end | `server/runs/` (the `/runs` doors), the run→worker routing for keys and resize, `tests/e2e/`, `ai-router-worker` packaging (`Dockerfile.worker`, a compose example) |

- **Shared web files:** `web/shell/places.ts` (the nav) and the route tree. Each UI agent adds its own entries only.
- **Settings vs tasks:** the space page is UI 2's task list, with a "Settings" link to UI 1's `space-settings` page
  (`/spaces/$slug/settings`).

## Attach over HTTP (S builds it, UI 2 uses it)

| Door | What |
| --- | --- |
| `GET /runs/:runId/terminal` | SSE. Each event's `data` is one base64 chunk of raw terminal bytes, in order. On connect, the last 256 KiB the run printed (a ring buffer per run, in memory) come first, then live chunks. The stream ends when the worker drops the terminal or the app stops. 404 if the run is unknown. |
| `POST /runs/:runId/keys` | `{ data: base64 }` → a channel `keys` message to the worker that ran this run, even after the run finished (a `needs_you` Claude Code stays open for 10 minutes). Answers 204, 404 for an unknown run, or 409 when its worker is offline. |
| `POST /runs/:runId/resize` | `{ cols, rows }` → a channel `resize` message. Answers the same as keys. |

- When a later run of the same task takes over the kept-open terminal, the bytes arrive under the new run's id. The
  Task page attaches to the latest `claude` run of the task.
- GraphQL `Run` already has `harness`, `status` and `workerName`. The page shows **Attach** when the latest run's
  harness is `claude` and its status is `running`, or `needs_you` and it finished less than 10 minutes ago.

## The GraphQL the UI uses

It is in `schema.graphql` (committed). The task operations are `startTask`, `sendToTask`, `stopTask`, `closeTask`
and `retryTask`. The subscriptions are `taskChanged(space)` and `runEventAdded(taskId)`, both over SSE through
graphql-yoga. Then there are the generated queries and CRUD for spaces, `space_*`, providers, servers, workers and
machines, plus `testProvider`, `testServer`, `setProviderApiKey`, `setServerEnv`, `setServerHeaders` and
`Worker.online`. A hand-written field on a generated type needs `id` selected in the same query.
