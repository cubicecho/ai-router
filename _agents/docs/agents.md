# The agents door: `/agents`

`/agents` serves agents to apps in OpenAI's chat completions shape. An **agent** is a workspace's tools plus one of
its runners. Each call is a task: ai-router runs the loop on a worker, and its stream carries every run event as
ai-router stores it. An app in remote mode (min-agent, task_server, telos) then runs no loop of its own and saves the
same events locally. Point an OpenAI client's base URL at `http://ai-router.lan:3000/agents`. There is no key: use it
only on a network you trust.

## Agent names

| `model` | The agent |
| --- | --- |
| `<workspace>`, such as `home` | The workspace's default runner, else its first. |
| `<workspace>/<runner>`, such as `home/qwen3` | That runner. The runner's name is everything after the first `/`. |

A workspace with no runners has no agents: nothing could claim its tasks.

## `GET /agents/models`

OpenAI's list, by workspace: the bare workspace, then each of its runners by name. `owned_by` is the workspace.

```json
{
  "object": "list",
  "data": [
    { "id": "home", "object": "model", "created": 0, "owned_by": "home" },
    { "id": "home/qwen3", "object": "model", "created": 0, "owned_by": "home" }
  ]
}
```

## `POST /agents/chat/completions`

```http
POST /agents/chat/completions
content-type: application/json
x-task-id: 0193…            (only to continue a task)

{ "model": "home/qwen3", "stream": true, "messages": [
  { "role": "system", "content": "Answer in metric." },
  { "role": "user", "content": "Turn the porch light on." }
] }
```

- **Without `X-Task-Id`**, a task is made in the workspace, on the agent's runner, and queued:
  - its **prompt** is the call's `system` and `developer` messages, joined by a blank line. Every run of the task puts
    it before the conversation;
  - its **conversation** is the call's other messages, in order. The last must be a user message with text: what to
    do. Earlier user, assistant and tool messages are kept as they came, so an app can hand a conversation it already
    had to an agent;
  - its title is the last message's first line.
- **With `X-Task-Id`**, the call's last user message goes to that task (of the agent's workspace; any other is 404).
  The rest of `messages` is not read: the task keeps its own conversation and prompt, and its runner.
  - A task that is **running** is **steered**: the text reaches the run's worker at once, joins the conversation at
    its next turn, and comes back in the run's finish. The answer is that run's. Steering a task whose worker is
    offline is refused (409, `conflict`).
  - Any other task stores the message and is queued; its next run answers.
- **`tools` is refused** when it holds any (400, `invalid_request`, `param: "tools"`): an agent's tools are its
  workspace's servers'. Other OpenAI fields (`temperature`, `stream_options`, …) are ignored.

The answer carries `X-Task-Id` (the task) and `X-Run-Id` (the run that answers), sent once a worker has claimed the
run. A run that fails and is queued again (its worker went away) is followed onto the next one; `X-Run-Id` stays the
first.

The body may be up to 32 MB.

### Not streamed

OpenAI's chat completion once the task settles: `id` is `chatcmpl-<runId>`, the answer is the task's last assistant
message, and `usage` is the run's.

```json
{
  "id": "chatcmpl-0193…", "object": "chat.completion", "created": 1765250000, "model": "home/qwen3",
  "choices": [{ "index": 0, "message": { "role": "assistant", "content": "It's on." }, "finish_reason": "stop" }],
  "usage": { "prompt_tokens": 812, "completion_tokens": 9, "total_tokens": 821 }
}
```

### Streamed (`"stream": true`)

`text/event-stream`, with a `: ping` comment every 15 seconds while it waits. Two kinds of chunk, in this order:

1. **Each run event, as it is stored**, as agent-core's `progressChunk` writes it: a `chat.completion.chunk` with no
   choices and the event under `agent_core.event`. The event is agent-core's `RunEvent`, with the run's id as `runId`
   and ai-router's `seq` (from 1 within the run). Read one back with agent-core's `progressEvent(chunk)`.
2. **The answer**, once the task settles: one content chunk (`choices[0].delta.content`), a usage chunk (no choices,
   `usage`), a `finish_reason: "stop"` chunk, then `data: [DONE]`.

```text
data: {"id":"chatcmpl-0193…","object":"chat.completion.chunk","created":1765250000,"model":"home/qwen3","choices":[],"agent_core":{"event":{"runId":"0193…","seq":1,"at":1765250000123,"kind":"turn","text":"","name":"","exchange":"","ok":null,"usage":null}}}

data: {"id":"chatcmpl-0193…","object":"chat.completion.chunk","created":1765250000,"model":"home/qwen3","choices":[],"agent_core":{"event":{"runId":"0193…","seq":2,"at":1765250000456,"kind":"tool-call","id":"call_1","name":"lights__turn_on","text":"{\"entity\":\"light.porch\"}","exchange":"","ok":null,"usage":null}}}

data: {"id":"chatcmpl-0193…","object":"chat.completion.chunk","created":1765250000,"model":"home/qwen3","choices":[{"index":0,"delta":{"role":"assistant","content":"It's on."},"finish_reason":null}]}

data: {"id":"chatcmpl-0193…","object":"chat.completion.chunk","created":1765250000,"model":"home/qwen3","choices":[],"usage":{"prompt_tokens":812,"completion_tokens":9,"total_tokens":821}}

data: {"id":"chatcmpl-0193…","object":"chat.completion.chunk","created":1765250000,"model":"home/qwen3","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

No event is lost between the claim and the stream: the door reads the stored events back after the last `seq` it sent.
A steered call streams the running run's events from the moment the message arrived.

### `needs_you`, failure and the timeout

- A run that ends **`needs_you`** answers like one that ends idle, with what the agent asked: its last assistant
  message. Answer it with the next call, `X-Task-Id` set.
- A task that ends any other way (the run **failed**, or the task was stopped or closed) answers OpenAI's error
  envelope, 502 `upstream_failed` with the run's error, or on a stream that envelope as one chunk, then `[DONE]`.
- The wait has the chat timeout (10 minutes). Past it, a plain call answers 504 `upstream_timeout` naming the task; a
  stream ends with that envelope as one chunk and `[DONE]`. The task goes on: follow it with the events door below.
- **Hanging up stops nothing.** The task goes on; stop it with the stop door.

## `GET /agents/tasks/:id/events?run=<runId>&after=<seq>`

Catching up: SSE, each event as the event chunk above. First the run's stored events after `after` (0 when left out),
then its live ones until the run ends, then `data: [DONE]`. `run` left out is the task's latest run, or the next one
claimed when it has none yet. The answer carries `X-Task-Id`, and `X-Run-Id` when the run is known. A run that has
ended replays and ends at once.

404 (`not_found`) for a task ai-router doesn't have, or a run that isn't the task's. 400 for an `after` that isn't a
whole number.

## `POST /agents/tasks/:id/stop`

Stops a queued or running task: it is `cancelled`, and a running run's worker is told to stop. 204, or 404 for a task
ai-router doesn't have, or 400 (`invalid_request`) for a task that is neither queued nor running. A call waiting on the
task answers as a failure.

## Errors

Every refusal is OpenAI's envelope: `{ "error": { "message", "type", "param", "code" } }`.

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_request` | The body isn't a chat request (`param` names the field), holds `tools`, or its conversation asks nothing. |
| 404 | `model_not_found` | `model` names no agent. |
| 404 | `not_found` | `X-Task-Id`, or the path's task or run, names none of the workspace's. |
| 409 | `conflict` | Steering a running task whose worker is offline. |
| 413 | `request_too_large` | The body is over 32 MB. |
| 502 | `upstream_failed` | The task ended failed, stopped or closed. |
| 504 | `upstream_timeout` | The task didn't settle within the chat timeout; it goes on. |
