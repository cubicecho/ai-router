"""Times a loader door's first request with its servers cold, and kept warm.

    python3 warm.py [trials] [port]

Each trial starts a fresh ai-router (`serve.ts`, in-memory) on the port, fills it with `setup.py`, and times the
prompt hook against `bench-large-loader` (20 command servers, 200 tools):

- `cold`: the first request, which starts every server.
- `kept warm`: every server set to keep warm, waited for until running, then the first request.
- `repeat`: a second request on the same app, every server running: the hook's own cost, node's start included.

The hook runs with a long timeout so the time is the door's; `fits 3 s` says whether its default would have answered.
"""

import json
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.request

import setup

HERE = pathlib.Path(__file__).resolve().parent
PROMPT = "Refund $12.50 on invoice INV-20931."
DEFAULT_TIMEOUT_S = 3
READY_WAIT_S = 120


def wait_up(url):
    for _ in range(100):
        try:
            urllib.request.urlopen(f"{url}/healthz")
            return
        except OSError:
            time.sleep(0.2)
    raise SystemExit("ai-router did not come up")


def hook(door):
    start = time.time()
    out = subprocess.run(["node", str(setup.HOOK), "--url", door, "--timeout", "60000"], input=json.dumps(
        {"prompt": PROMPT, "hook_event_name": "UserPromptSubmit"}), capture_output=True, text=True).stdout
    took = time.time() - start
    if "refund_invoice" not in out:
        raise SystemExit(f"the hook found nothing: {out!r}")
    return took


def all_running(url):
    servers = setup.gql(url, "{ servers { id kind runtime { state } } }")["servers"]
    return all(s["runtime"]["state"] == "running" for s in servers if s["kind"] == "command")


def trial(port, keep_warm):
    url = f"http://127.0.0.1:{port}"
    app = subprocess.Popen(["node", str(HERE / "serve.ts"), str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        wait_up(url)
        with tempfile.TemporaryDirectory() as conds:
            sys.argv = ["setup.py", url, conds]
            setup.main()
        waited = 0.0
        if keep_warm:
            start = time.time()
            setup.gql(url, "mutation { updateServers(set: { keepWarm: true }) { id } }")
            while not all_running(url):
                if time.time() - start > READY_WAIT_S:
                    raise SystemExit("the servers kept warm never all ran")
                time.sleep(0.1)
            waited = time.time() - start
        door = f"{url}/mcp/w/bench-large-loader"
        return hook(door), hook(door), waited
    finally:
        app.terminate()
        app.wait()


def main():
    trials = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 3093
    rows = []
    for n in range(1, trials + 1):
        for keep_warm in (False, True):
            first, repeat, waited = trial(port, keep_warm)
            rows.append((n, "kept warm" if keep_warm else "cold", first, repeat, waited))
            print(f"trial {n} {rows[-1][1]}: first {first:.2f}s, repeat {repeat:.2f}s, warming took {waited:.2f}s",
                  flush=True)
    print("\n| trial | servers | first request | fits 3 s | repeat | warming (before) |\n|---|---|---|---|---|---|")
    for n, kind, first, repeat, waited in rows:
        print(f"| {n} | {kind} | {first:.2f} s | {'yes' if first <= DEFAULT_TIMEOUT_S else 'no'} | {repeat:.2f} s"
              f" | {f'{waited:.2f} s' if waited else '—'} |")


if __name__ == "__main__":
    main()
