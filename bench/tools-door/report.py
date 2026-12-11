"""Works out each run's result and timings, and writes them as CSV.

    python3 report.py <results dir>

- passed: the answer carries the task's receipt, which only the right tool called with the right arguments answers.
- found: the run called the task's tool, with any arguments, directly or through a loader's `call_tool`; refused:
  calls of it that were refused for their arguments.
- confused: the run called the task's near miss.
- searches: calls that look for or load tools rather than use one: ToolSearch, and a loader's `search_tools` and
  `load_tools`.
- time_to_tool_s: from launching `claude -p` to its first call of the task's tool.
- startup_tokens: the context of the first model request (input, cache read and cache write): what the tool list and
  the deferred-tool list cost before anything happens.
"""

import csv
import datetime
import json
import pathlib
import statistics
import sys

from tasks import TASKS, grade

TASK_BY_ID = {t["id"]: t for t in TASKS}


def iso(ts):
    return datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()


def called_tool(name, inp):
    """The workspace tool a tool use calls, `<server>__<tool>`: its own name, or the one a loader's `call_tool` names."""
    if name == "mcp__acme__call_tool":
        return inp.get("name")
    return name.removeprefix("mcp__acme__")


def parse(path):
    task_id, rest = path.stem.split("__", 1)
    cond, rep = rest.rsplit("__", 1)
    arm, size = cond.split("__")
    task = TASK_BY_ID[task_id]
    target = f"{task['server']}__{task['tool']}"
    near = f"{task['near_server']}__{task['near']}"
    start = end = result = startup = t_tool = None
    timeout, calls, searches, confused, refused, found_ids = False, 0, 0, False, 0, set()
    for line in path.read_text().splitlines():
        try:
            d = json.loads(line)
        except ValueError:
            continue
        kind = d.get("type")
        if kind == "bench_start":
            start = d["at"]
        elif kind == "bench_end":
            end = d["at"]
        elif kind == "bench_timeout":
            timeout = True
        elif kind == "result":
            result = d
        elif kind == "assistant":
            usage = d["message"].get("usage") or {}
            if startup is None and usage:
                startup = sum(usage.get(k, 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
            for c in d["message"]["content"]:
                if c.get("type") != "tool_use":
                    continue
                calls += 1
                searches += c["name"] in ("ToolSearch", "mcp__acme__search_tools", "mcp__acme__load_tools")
                called = called_tool(c["name"], c.get("input") or {})
                confused |= called == near
                if called == target:
                    found_ids.add(c["id"])
                    if t_tool is None:
                        t_tool = iso(d["timestamp"]) - start
        elif kind == "user":
            for c in d["message"].get("content") or []:
                if isinstance(c, dict) and c.get("tool_use_id") in found_ids and "Refused" in json.dumps(c.get("content")):
                    refused += 1
    answer = (result or {}).get("result") or ""
    usage = (result or {}).get("usage") or {}
    return {
        "task": task_id, "arm": arm, "catalogue": size, "rep": int(rep),
        "passed": int(grade(task, answer)), "found": int(bool(found_ids)), "confused": int(confused),
        "refused": refused, "time_to_tool_s": round(t_tool, 1) if t_tool is not None else "",
        "wall_s": round(end - start, 1), "duration_s": round(((result or {}).get("duration_ms") or 0) / 1000, 1),
        "timeout": int(timeout), "cost_usd": round((result or {}).get("total_cost_usd") or 0, 4),
        "turns": (result or {}).get("num_turns") or 0, "tool_calls": calls, "searches": searches,
        "startup_tokens": startup or 0,
        "input_tokens": sum(usage.get(k, 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")),
        "output_tokens": usage.get("output_tokens", 0),
    }


def mean(rows, key):
    values = [r[key] for r in rows if r[key] != ""]
    return round(statistics.mean(values), 2) if values else ""


def summarize(rows):
    groups = {}
    for r in rows:
        groups.setdefault((r["arm"], r["catalogue"]), []).append(r)
    return [{
        "arm": arm, "catalogue": size, "runs": len(rs),
        "pass_rate": round(100 * mean(rs, "passed"), 1), "found_rate": round(100 * mean(rs, "found"), 1),
        "confused_rate": round(100 * mean(rs, "confused"), 1), "refused": sum(r["refused"] for r in rs),
        "mean_time_to_tool_s": mean(rs, "time_to_tool_s"), "mean_wall_s": mean(rs, "wall_s"),
        "median_wall_s": round(statistics.median(r["wall_s"] for r in rs), 1),
        "mean_tool_calls": mean(rs, "tool_calls"), "mean_searches": mean(rs, "searches"),
        "mean_startup_tokens": round(mean(rs, "startup_tokens")), "mean_input_tokens": round(mean(rs, "input_tokens")),
        "mean_cost_usd": mean(rs, "cost_usd"), "timeouts": sum(r["timeout"] for r in rs),
    } for (arm, size), rs in sorted(groups.items())]


def write(path, rows):
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def main():
    results = pathlib.Path(sys.argv[1])
    rows = [parse(p) for p in sorted((results / "runs").glob("*.jsonl")) if '"type": "bench_end"' in p.read_text()]
    conds = summarize(rows)
    write(results / "runs.csv", rows)
    write(results / "conditions.csv", conds)
    cols = list(conds[0])
    print("| " + " | ".join(cols) + " |\n|" + "---|" * len(cols))
    for c in conds:
        print("| " + " | ".join(str(c[k]) for k in cols) + " |")


if __name__ == "__main__":
    main()
