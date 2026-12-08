# Round 2 contracts (steps 2 and 3)

Four agents build these at the same time, in separate worktrees. This file fixes where their work meets. Keep to the
names below; a mismatch means a merge fix later.

## Ownership

| Agent | Owns |
| --- | --- |
| A: models | `server/providers/`, `server/models/` (new), the `/v1` door in `server/spaces/doors.ts` |
| B: tools | `server/servers/`, `server/tools/` (new), the `/mcp` door in `server/spaces/doors.ts` |
| C: tasks | `server/tasks/`, `server/runs/`, `server/workers/`, `server/spaces/graphql.ts`, the `/workers` and `/runs` doors |
| D: claude | `ai-router-worker/harness/claude*`, and the worker's wiring for `keys`, `resize`, `input` and terminal output |

`server/spaces/doors.ts` is shared by A and B. A replaces the `/v1` part with `createModelsDoor(...)` from
`server/models/door.ts`, and B replaces the `/mcp` part with `createToolsDoor(...)` from `server/tools/door.ts`.
Each touches only its own line in `doors.ts`.

## Hooks between the doors

C plugs the tasks into A's `/v1` and B's `/mcp` through these interfaces. A and B define them in their own folders
and accept them as an optional argument. C implements them in `server/tasks/door-hooks.ts`. `server/app.ts` wires
them; the last agent to merge adds that wiring, and I fix it at merge time.

```ts
// server/models/door.ts (A)
export interface RunnerChat {
  /** The runners a space offers as models on /v1/models: `{ id, ownedBy: 'ai-router' }`. */
  listRunnerModels(spaceSlug: string): Promise<Array<{ id: string }>>;
  /**
   * Answers a chat completion whose `model` is a runner name or `agent`: makes or continues a task (taskId from
   * `X-Task-Id`), waits for its run, and returns an OpenAI chat completion (non-streamed) or a stream of chunks.
   * Returns undefined when `model` names no runner, so the door answers 404 model_not_found.
   */
  complete(input: { spaceSlug: string; model: string; taskId: string | null; body: unknown; signal: AbortSignal }):
    Promise<Response | undefined>;
}
export function createModelsDoor(deps: { db: DB; box: SecretBox; runnerChat?: RunnerChat }): express.Router;

// server/tools/door.ts (B)
export interface ExtraTools {
  /** Tools added to every space's /mcp beside its servers' tools, e.g. start_task. Names must not contain `__`. */
  list(spaceSlug: string): Promise<Array<{ name: string; description: string; inputSchema: object }>>;
  call(spaceSlug: string, name: string, args: unknown): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }>;
}
export function createToolsDoor(deps: { db: DB; box: SecretBox; extraTools?: ExtraTools }): express.Router;
```

- Provider models are named `<provider>/<model>` on `/v1`. A space offers the provider models listed in
  `space_models`.
- Server tools are named `<server>__<tool>`. A space offers the tools of the servers listed in `space_servers`.

## GraphQL that C adds (the UI is built against it next round)

```graphql
extend type Mutation {
  startTask(space: String!, message: String!, title: String, runnerId: ID): Task!
  sendToTask(taskId: ID!, text: String!): Task!   # running: steer; idle/needs_you: queue the next run
  stopTask(taskId: ID!): Task!                    # cancel the running run → cancelled
  closeTask(taskId: ID!): Task!                   # → done
  retryTask(taskId: ID!): Task!                   # failed/cancelled → queued
}
extend type Subscription {
  taskChanged(space: String!): Task!              # any task in the space changed status or title
  runEventAdded(taskId: ID!): RunEvent!           # live events of the task's runs, in order
}
extend type Worker { online: Boolean! }
```

The generated queries already serve tasks, task messages, runs, run events, machines and workers. C makes sure the
relations let the UI read `space → tasks (filter by status) → messages, runs → events`.

## What A and B add for the UI

- A: `testProvider(id: ID!): ProviderTest!`, `{ ok: Boolean!, models: [String!]!, error: String }`, which lists the
  provider's models live.
- B: `testServer(id: ID!): ServerTest!`, `{ ok: Boolean!, tools: [ServerTool!]!, error: String }`, where `ServerTool`
  is `{ name, description }`.
