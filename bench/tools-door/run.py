"""Runs every task in every condition and keeps each run's stream.

    python3 run.py <conditions dir> <results dir> <reps> <parallel> [model]

Each run is one headless `claude -p` in a condition's folder, with only that folder's settings and the workspace's
`/mcp/w/<workspace>` as its one MCP server. Only the workspace's tools and Claude Code's tool search are allowed.
The stream is kept as <results>/runs/<task>__<condition>__<rep>.jsonl, so a rerun skips what is done.
"""

import concurrent.futures as cf
import json
import pathlib
import subprocess
import sys
import time

from tasks import TASKS

TIMEOUT_S = 600
ALLOWED = ["ToolSearch", "mcp__acme__*"]
BLOCKED = ["Bash", "Read", "Glob", "Grep", "Edit", "Write", "NotebookEdit", "Agent", "WebFetch", "WebSearch", "Skill"]


def run(cond_dir, out, task, model):
    cmd = ["claude", "-p", "--output-format", "stream-json", "--verbose", "--setting-sources", "project",
           "--no-session-persistence", "--strict-mcp-config", "--mcp-config", str(cond_dir / ".mcp-config.json"),
           "--allowedTools", *ALLOWED, "--disallowedTools", *BLOCKED]
    if model:
        cmd += ["--model", model]
    cmd += ["--", task["prompt"]]
    start = time.time()
    with open(out, "w") as f:
        f.write(json.dumps({"type": "bench_start", "at": start}) + "\n")
        f.flush()
        try:
            subprocess.run(cmd, cwd=cond_dir, stdout=f, stderr=subprocess.STDOUT, timeout=TIMEOUT_S, stdin=subprocess.DEVNULL)
        except subprocess.TimeoutExpired:
            f.write(json.dumps({"type": "bench_timeout"}) + "\n")
        f.write(json.dumps({"type": "bench_end", "at": time.time()}) + "\n")
    print(f"{out.stem} {time.time() - start:.0f}s", flush=True)


def done(path):
    return path.exists() and '"type": "bench_end"' in path.read_text()


def main():
    conds, results, reps, parallel = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
    model = sys.argv[5] if len(sys.argv) > 5 else None
    (results / "runs").mkdir(parents=True, exist_ok=True)
    jobs = []
    for rep in range(1, reps + 1):
        for task in TASKS:
            for cond in sorted(p for p in conds.iterdir() if p.is_dir()):
                out = results / "runs" / f"{task['id']}__{cond.name}__{rep}.jsonl"
                if not done(out):
                    jobs.append((cond, out, task))
    print(f"{len(jobs)} runs to do", flush=True)
    with cf.ThreadPoolExecutor(parallel) as pool:
        list(pool.map(lambda j: run(*j, model), jobs))


if __name__ == "__main__":
    main()
