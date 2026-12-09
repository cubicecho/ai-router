# The models door: `/s/<workspace>/v1`

Each workspace serves OpenAI's chat completions and model list at `/s/<workspace>/v1`, for apps. Point an OpenAI client's
base URL at it, such as `http://ai-router.lan:3000/s/default/v1`. There is no key: use it only on a network you trust.

## Model names

| `model` | What answers |
| --- | --- |
| `<provider>/<model>`, such as `ollama/qwen3:32b` | The provider named `ollama`, asked for `qwen3:32b`. Any model of any provider. |
| Anything else, such as a runner's name or `agent` | The workspace's runners: a task is made, or continued with `X-Task-Id`, and its answer returned. Until the tasks are wired in, every such name is `model_not_found`. |

The provider's name is the part before the first `/`, so a model name may itself hold a slash
(`openrouter/meta-llama/llama-3-70b` is `meta-llama/llama-3-70b` at `openrouter`).

## `GET /models`

OpenAI's list: the workspace's runners (`owned_by` is `ai-router`). Provider models are not listed, but any of them
answers.

```json
{ "object": "list", "data": [{ "id": "agent", "object": "model", "created": 0, "owned_by": "ai-router" }] }
```

## `POST /chat/completions`

A provider model is sent to `<baseUrl>/chat/completions` with the provider's key as a bearer token and `model` set to
the provider's own name for it; the rest of the body goes as it came. The answer comes back as the provider sent it:

- its status and body, its own errors included;
- a stream (`"stream": true`) passed through untouched, chunk by chunk, a usage chunk included when the provider sends
  one (ask for it with `stream_options.include_usage`);
- of its headers, `content-type`, `cache-control`, `retry-after`, `retry-after-ms` and every `x-ratelimit-*`.

A runner call carries the `X-Task-Id` header, when sent, to the task it continues.

The body may be up to 32 MB: a call carries the whole conversation.

## Errors

Every refusal the door makes itself is OpenAI's envelope,
`{ "error": { "message", "type", "param", "code" } }`:

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_request` | The body is not JSON, or has no `model` string. |
| 404 | `not_found` | There is no workspace with that slug, or the path is not one of the two above. |
| 404 | `model_not_found` | No provider and no runner has the name. |
| 413 | `request_too_large` | The body is over 32 MB. |
| 502 | `upstream_failed` | The provider could not be reached. |
| 504 | `upstream_timeout` | The provider sent no headers within 10 minutes. A stream then runs as long as it runs. |

## Testing a provider

`testProvider(id)` in GraphQL asks a provider for its models now (`GET <baseUrl>/models`, with its key) and answers
`{ ok, models, error }`. A failure is told in `error`, not thrown.
