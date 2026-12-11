# The models door: `/v1`

The app serves OpenAI's API at `/v1`, for apps, as llm-router's plain `/v1` does: every
provider's models, by `<provider>/<model>`. Point an OpenAI client's base URL at it, such as
`http://ai-router.lan:3000/v1`. There is no key: use it only on a network you trust.

Agents (a workspace's tools and one of its runners) are not models here: they are tools on root `/mcp` ([mcp.md](mcp.md)).

The same door is served again under a workspace, at `/v1/w/<workspace>` (`http://ai-router.lan:3000/v1/w/default`):
everything below holds there too, and the calls made through it are counted to that workspace (see "Usage"). It is
the `modelsUrl` a run is handed, so a run's model calls count to its workspace.

## Model names

Every `model` is `<provider>/<model>`, such as `ollama/qwen3:32b`: the provider named `ollama`, asked for `qwen3:32b`.
Any model of any provider answers, listed or not.

The provider's name is the part before the first `/`, so a model name may itself hold a slash
(`openrouter/meta-llama/llama-3-70b` is `meta-llama/llama-3-70b` at `openrouter`).

A pool's name is a model too, such as `fast`: it has no `/`, so it never reads as a `<provider>/<model>` (see "Pools").

## Pools

A pool is one model name over several targets, each a provider's model (`lab/qwen3:32b`, `gpu/qwen3:32b`), in order.
Settings → Pools makes them; GraphQL writes them with `savePool(id, name, strategy, affinity, maxLoadFactor, enabled,
targets)`, which replaces the targets in one transaction, and deletes them with `deletePool`. A pool's name is letters,
digits, dashes and underscores, and no provider’s; it has at most 32 targets (`POOLS_DEFAULTS.maxTargets`).

A `POST` whose `model` names a pool that is on goes to one of its targets whose provider is on, with `model` set to
that target's model; everything else is as for a `<provider>/<model>`. Which target:

- **Strategy**, for a call no sticky key decides: `least_busy` (the fewest calls in flight, the first in order on a
  tie), `round_robin` (each in turn, in order) or `random`.
- **Affinity** `sticky`: calls that share a key go to the target the key ranks highest (rendezvous hashing, so a
  target leaving moves only its own keys). The key is the `X-Session-Id` header, else the body's `prompt_cache_key`,
  else its `user`, else a hash of its system messages and first user message, so a conversation stays where its
  provider has its prefix cached. A call with none of these is placed by the strategy. `none` places every call by the
  strategy.
- **`max_load_factor`** (at least 1, or none): a sticky call passes over a target already holding more than that many
  times the pool's average in flight (counting the call), to the next its key ranks.

Each target's calls in flight and how its last call ended (`failed` for a 5xx or a 429, the door's own 502 and 504
included) are kept in memory, per provider and model, and read by `poolLoad(name)`; the Pools page shows them live.
A restart starts them at zero. The outcome is only shown: a target that failed is still picked, and a call that fails
is never sent to another target (llm-router doesn't either). A pool turned off is left out and answers 404
`model_not_found`; a pool whose targets' providers are all off (or that has none) answers 503 `no_target`.

`GET /v1/models` lists every pool that is on after the providers' models, `owned_by: "pool"`, and `GET
/v1/models/<pool>` answers it alone. A pool's name can be picked as an `agent-core` or `opencode` runner's model.
`GET /v1/props` takes no pool.

## Providers turned off, and their headers

A provider can be turned off on the Providers page (its `enabled` column) without deleting it. One that is off is
left out of `GET /v1/models` and never asked, and every name under it answers 404 `model_not_found`, on
`GET /v1/models/<id>` and on every `POST`. Its models can't be picked as new runners; runners already on them stay, and
their tasks fail at this door with `model_not_found` until it is turned on again.

A provider may also have headers of its own, such as OpenRouter's `X-Title` or OpenAI's `OpenAI-Project`. They are
sealed like its key, written through `setProviderHeaders` (served back only as `headerNames`, lower-cased), and sent
on every call to it: the model lists, `testProvider` and every forward. One named `authorization` replaces the key's
bearer token.

## `GET /v1/models`

OpenAI's list: the models of every provider that is on, as each provider lists them, named `<provider>/<model>`, `owned_by` the
provider's name. The providers are asked all at once (`GET <baseUrl>/models`, each with its own key as a bearer
token and its own headers), and each may take 5 seconds (`MODEL_LIST_DEFAULTS.timeoutSeconds`). A provider that fails, refuses its
key or takes longer is left out of the list; its models still answer on every `POST`.

```json
{ "object": "list", "data": [{ "id": "ollama/qwen3:32b", "object": "model", "created": 0, "owned_by": "ollama" }] }
```

Each provider's answer is kept in memory for 60 seconds (`MODEL_LIST_DEFAULTS.cacheSeconds`), a failure included, so
a provider that is down costs one wait a minute rather than one on every list. It is dropped when the provider is
edited (turned on or off too), its key or headers set, or it is deleted. `providerModels(refresh: true)` asks every provider now.

### llama.cpp's served window

A provider whose list looks like llama.cpp's (an entry `owned_by: "llamacpp"`, or carrying `meta.n_ctx_train`) is
also asked `GET <root>/props?model=<id>` for each running model, and its entries carry `context_length`: the window
the model is served in (`default_generation_settings.n_ctx`), often far smaller than the one it was trained with. A
router's model that is not loaded (`status.value` other than `loaded`) isn't asked, since asking could start it. The
windows are kept with the list. No other provider is asked anything more.

`<root>` is the provider's base URL less its trailing slashes and then one trailing `/v1`: llama.cpp serves `/props`
beside its `/v1`, not under it (`http://gpu:8080/v1` → `http://gpu:8080/props`).

## `GET /v1/models/<id>`

One model, in the same shape, such as `GET /v1/models/ollama/qwen3:32b`. Only the provider the id names is read,
from the same kept list. A model it doesn't list, an unknown provider, a provider that is off, and a provider that fails
to answer are all 404 `model_not_found`.

## `GET /v1/props?model=<provider>/<model>`

llama.cpp's `/props`, for a client that reads a model's served window: sent to the provider the model names, at
`<root>/props?model=<model>` (the root as above) with its key and headers, and answered as it came, its status included. It may
take 10 seconds (`MODELS_DOOR_DEFAULTS.propsTimeoutSeconds`). No `model` is 400 `invalid_request`; a name that is no
`<provider>/<model>` of a provider that is on is 404 `model_not_found`.

## `POST /v1/<path>`

Any `POST` whose JSON body has a `model` string is sent on: `chat/completions`, `embeddings`, `responses`,
`completions`, and whatever else the provider speaks. Agents' runs call `/v1/chat/completions` here too.

The call is sent to the provider's `<baseUrl>/<path>` (with the caller's query) with the provider's key as a bearer token, its own headers, and `model`
set to the provider's own name for it; the rest of the body goes as it came. The answer comes back as the provider
sent it:

- its status and body, its own errors included;
- a stream (`"stream": true`) passed through untouched, chunk by chunk, a usage chunk included when the provider sends
  one (the door asks for it on a streamed completion: see "Usage");
- of its headers, `content-type`, `cache-control`, `retry-after`, `retry-after-ms` and every `x-ratelimit-*`.

The body may be up to 32 MB: a call carries the whole conversation.

The path stays under the provider's base URL: a `.` or `..` segment, written or encoded, is refused, and every
segment is encoded again before it is sent, so an encoded `/` stays inside its segment.

## Usage

Every `POST` answered with a 2xx is counted, per UTC day, provider, model (the provider's own name for it) and
workspace, in the `usage` table (a call that named a pool counts under the provider and model that answered it; the
pool itself is not recorded): one more call, and the input and output tokens the provider's own `usage` reported.
Nothing is tokenized. The door reads `usage.prompt_tokens` and `usage.completion_tokens` (chat completions,
completions, embeddings) or `usage.input_tokens` and `usage.output_tokens` (the Responses API), from a JSON answer, from
a stream's last chunk that carries them, or from a Responses stream's `response.completed` event. A stream is read a
line at a time as it passes, never kept; a JSON answer over 8 MB (`USAGE_DEFAULTS.maxReadBodyBytes`) is relayed and
counted as a call with no tokens, as is any answer that reports none. A refusal, the provider's or the door's, is not
counted. The counts are written after the answer, off its path: a write that fails is logged and lost, never the call.

**`stream_options.include_usage`.** A streamed `chat/completions` or `completions` reports its tokens only when asked,
so the door adds `stream_options.include_usage: true` unless the caller set `include_usage` itself. The usage chunk
(no `choices`, as OpenAI sends it) is passed on to the caller whether they asked or not, as llm-router does: OpenAI's
clients skip it. A provider that refuses the field (a 4xx whose body names `stream_options` or `include_usage`) is sent
the call again without it, and is not sent it again while the app runs, so its streams count calls but no tokens. A
caller's own `stream_options` is never taken out: its refusal is relayed.

**Workspaces.** A call through `/v1/w/<workspace>` counts to that workspace; a call on `/v1`, or through a slug no
workspace has, counts to none. Deleting a provider or a workspace deletes its counts.

GraphQL reads them with `usageReport(days: 30)`: one total per day, provider, model and workspace over the last days,
today included, newest first (1 to 366 days). `resetUsage(providerId, workspaceId)` deletes them: every one, or only a
provider's or a workspace's. The Providers page shows the last 30 days per provider and model, with Reset usage, and
a workspace's General tab its total.

## Errors

Every refusal the door makes itself is OpenAI's envelope,
`{ "error": { "message", "type", "param", "code" } }`:

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_request` | The body is not JSON, has no `model` string, or the path has a `.` or `..` segment; `GET /v1/props` has no `model`. |
| 404 | `not_found` | Any method and path other than the above, such as `GET /v1/embeddings`. |
| 404 | `model_not_found` | The name is no `<provider>/<model>` of a provider that is on, nor the name of a pool that is on. |
| 413 | `request_too_large` | The body is over 32 MB. |
| 502 | `upstream_failed` | The provider could not be reached. |
| 503 | `no_target` | The pool named has no target whose provider is on. |
| 504 | `upstream_timeout` | The provider sent no headers within 10 minutes (10 seconds for `/props`). A stream then runs as long as it runs. |

## Testing a provider

`testProvider(id)` in GraphQL asks a provider for its models now (`GET <baseUrl>/models`, with its key and headers),
on or off, and answers
`{ ok, models, error }`. A failure is told in `error`, not thrown. It never reads the kept list.

`providerModels(refresh)` lists the models of every provider that is on, as `/v1/models` sees them: `{ provider, models { id
contextLength }, skipped { reason message } }`, where `skipped` says why a provider is left out (`timeout`,
`refused_key` for a 401 or 403, `unreachable`, `bad_answer` for any other error or an answer that is no model list).
It reads the kept lists; `refresh: true` asks every provider now. The Providers page shows each one's count, or
why it is left out.
