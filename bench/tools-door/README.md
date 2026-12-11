# A workspace's tools door, at 20 and 200 tools

A benchmark of `/mcp/w/<workspace>` as Claude Code sees it: whether a session finds the one tool a task needs and
calls it right, and what the tool list costs in context and time, as a workspace grows from 20 tools to 200.

| Arm | How Claude Code takes the workspace's tools |
| --- | --- |
| `search` | As it ships: MCP tools deferred, found through its tool search |
| `eager` | `ENABLE_TOOL_SEARCH=false`: every tool's full schema in every request |
| `loader` | The same servers in a workspace in loader mode: `search_tools`, `load_tools` and `call_tool` only |
| `loader-hook` | Loader mode, and `ai-router-worker/tools-hook.ts` as a UserPromptSubmit hook: the five best matches for the prompt, with their definitions, in context before the first turn |

Each arm runs against `bench-small` (11 servers, 20 tools) and `bench-large` (20 servers, 200 tools), or their loader
copies `bench-small-loader` and `bench-large-loader`: eight conditions.

## The catalogue and the tasks

`corpus.py` makes a made-up company's tools, served by `fixture-server.ts`, one command server per catalogue server.
Eight are targets (roll out a flag, open an incident, roll back a deploy, who is on call, add a DNS record, rotate a
secret, refund an invoice, grant repo access). Each has a near miss on another server (an experiment split, a support
ticket, cancelling a pipeline, …). The rest is generated filler. A target answers its receipt only when called with
the arguments its task asks for, and refuses anything else, so a task (`tasks.py`) passes only when its answer carries
the receipt. No model grades.

## What is measured

Per run (`report.py`): passed, whether the target was called (`found`), whether the near miss was (`confused`), calls
of the target refused for their arguments, seconds to the first call of the target, wall-clock time, tool calls and
tool searches, cost, and **startup tokens**: the context of the first model request, which is what the tool list
costs a session before it does anything.

## Running it

Needs Claude Code (`claude`) signed in, Node 26 and Python 3, from the repo's root with `npm ci` done.

```bash
# 1. An ai-router over an in-memory PGlite, with no providers: nothing but the tools door is used.
node bench/tools-door/serve.ts 3091

# 2. The catalogue's servers and the two workspaces on it, and a folder per condition.
cd bench/tools-door
python3 setup.py http://127.0.0.1:3091 /tmp/tools-conds

# 3. Every task in every condition, twice, eight at a time (128 runs). Pass a model to pin one.
python3 run.py /tmp/tools-conds results 2 8

# 4. The tables.
python3 report.py results
```

Each run is `claude -p` in a condition's folder with `--setting-sources project` and `--strict-mcp-config`, so your
own settings, CLAUDE.md, plugins and MCP servers stay out of it. Only the workspace's tools and `ToolSearch` are
allowed. A rerun of `run.py` skips the runs that finished.

## Results, 2026-12-11

128 runs plus 64 reruns, 16 per row, Claude Code on its default model, the loader tools marked `anthropic/alwaysLoad`.
Every run passed and none called a near miss: these tasks name what to act on, so they tell the arms apart on cost
and time, not on finding the tool.

| Arm | Tools | First call of the target | Whole run | Tool calls | First request |
| --- | --- | --- | --- | --- | --- |
| eager | 20 / 200 | 1.9 / 2.0 s | 4.1 / 4.4 s | 1 | 31.9k / 56.6k tokens |
| search | 20 / 200 | 3.1 / 3.1 s | 5.5 / 5.5 s | 2 | 16.4k / 19.3k tokens |
| loader | 20 / 200 | 3.4 / 3.8 s | 5.6 / 6.1 s | 2.1 / 2.4 | 16.8k tokens |
| loader-hook | 20 / 200 | 2.4 / 2.3 s | 4.7 / 4.8 s | 1 | 17.5k tokens |

- A schema in the list costs about 140 tokens a request; Claude Code's deferred list about 16 a tool.
- The loader's context is the same for any number of tools. With the hook, the target is in context before the first
  turn, and the run is one call, within half a second of listing every schema.
- Before the loader tools were marked `anthropic/alwaysLoad`, Claude Code searched for `call_tool` itself first: loader
  took 7.1–7.3 s, and loader-hook 6.0 s and two calls.
- Ranking was BM25 written by hand then; it is MiniSearch now, which puts each task's target first among the 200 too.

## Keeping servers warm, and the server overview (2026-12-11)

`python3 warm.py [trials] [port]` times a loader door's first request on `bench-large` (20 command servers), on a
fresh app each trial: cold, and with every server kept warm.

| Servers | First request | Within the hook's 3 s timeout |
|---|---|---|
| cold | 4.8–5.0 s | no: the hook adds nothing |
| kept warm | 0.28–0.31 s | yes, as fast as any later request |

`BENCH_PROMPTS=vague` asks the same tasks without the target tool's words. Loader mode, 16 runs a row, every run
passed:

| `search_tools` description | Tool calls (20 / 200 tools) | Searches | Input tokens |
|---|---|---|---|
| no server overview | 2.0 / 2.06 | 1.0 / 1.06 | 51k / 52k |
| overview, bare tool names | 2.75 / 2.5 | 1.75 / 1.5 | 65k / 61k |
| overview, full names | 2.0 / 2.0 | 1.0 / 1.0 | 52k / 53k |

Bare names in the overview sent the model to `load_tools(refund_invoice)`, which was no tool, and then to a search.
With full names, half the runs load straight from the overview and call, with no search; the rest search. Either
way it is two calls, so on these tasks the overview is level. The model turns a vague prompt into the tool's words
before it searches, so search never failed to find the tool here.
