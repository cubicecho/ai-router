# The models door: `/v1`

The app serves OpenAI's chat completions and model list at `/v1`, for apps, as llm-router's plain `/v1` does: every
provider's models, by `<provider>/<model>`. Point an OpenAI client's base URL at it, such as
`http://ai-router.lan:3000/v1`. There is no key: use it only on a network you trust.

Agents (a workspace's tools and one of its runners) are not models here: they are on `/agents`.

## Model names

Every `model` is `<provider>/<model>`, such as `ollama/qwen3:32b`: the provider named `ollama`, asked for `qwen3:32b`.
Any model of any provider answers, listed or not.

The provider's name is the part before the first `/`, so a model name may itself hold a slash
(`openrouter/meta-llama/llama-3-70b` is `meta-llama/llama-3-70b` at `openrouter`).

## `GET /v1/models`

OpenAI's list: every provider's models, as each provider lists them, named `<provider>/<model>`, `owned_by` the
provider's name. The providers are asked all at once (`GET <baseUrl>/models`, each with its own key as a bearer
token), and each may take 5 seconds (`MODELS_DOOR_DEFAULTS.listTimeoutSeconds`). A provider that fails, refuses its
key or takes longer is left out of the list; its models still answer on `/chat/completions`.

```json
{ "object": "list", "data": [{ "id": "ollama/qwen3:32b", "object": "model", "created": 0, "owned_by": "ollama" }] }
```

## `POST /v1/chat/completions`

The call is sent to the provider's `<baseUrl>/chat/completions` with the provider's key as a bearer token and `model`
set to the provider's own name for it; the rest of the body goes as it came. The answer comes back as the provider
sent it:

- its status and body, its own errors included;
- a stream (`"stream": true`) passed through untouched, chunk by chunk, a usage chunk included when the provider sends
  one (ask for it with `stream_options.include_usage`);
- of its headers, `content-type`, `cache-control`, `retry-after`, `retry-after-ms` and every `x-ratelimit-*`.

The body may be up to 32 MB: a call carries the whole conversation.

## Errors

Every refusal the door makes itself is OpenAI's envelope,
`{ "error": { "message", "type", "param", "code" } }`:

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_request` | The body is not JSON, or has no `model` string. |
| 404 | `not_found` | The path is not one of the two above. |
| 404 | `model_not_found` | The name is no `<provider>/<model>`, or no provider has that name. |
| 413 | `request_too_large` | The body is over 32 MB. |
| 502 | `upstream_failed` | The provider could not be reached. |
| 504 | `upstream_timeout` | The provider sent no headers within 10 minutes. A stream then runs as long as it runs. |

## Testing a provider

`testProvider(id)` in GraphQL asks a provider for its models now (`GET <baseUrl>/models`, with its key) and answers
`{ ok, models, error }`. A failure is told in `error`, not thrown. `/v1/models` asks each provider the same way.
