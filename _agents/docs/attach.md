# Attach: `/runs/:runId/*`

A `claude` run is Claude Code in a terminal on the worker's machine; an `opencode` run gets one too, opencode's own
TUI on the run's session, opened when someone attaches. Attach shows that terminal live and types into
it. Three doors, no auth: use them only on a network you trust.

| Door | Answers |
| --- | --- |
| `GET /runs/:runId/terminal` | SSE. Each event's `data` is one base64 chunk of raw terminal bytes, in order. The run's last 256 KiB come first, then each chunk as the worker posts it. `: ping` every 15 s. 404 for a run the app doesn't have. |
| `POST /runs/:runId/keys` | `{ "data": "<base64>" }`: raw keystrokes, sent to the run's worker as a channel `keys` message. 204; 400 for a body that isn't that; 404 for an unknown run; 409 while its worker is offline. |
| `POST /runs/:runId/resize` | `{ "cols": 120, "rows": 40 }` (positive integers), sent as a channel `resize` message. Answers as `keys` does. |

`keys` and `resize` bodies are JSON, up to 64 KB.

## A terminal outlives its run

Each door takes a finished run too. Every `claude` run, `idle` or `needs_you`, leaves Claude Code open on its worker
for the task's next run, and its output still arrives under that run's id; keys and resizes for that id still reach
it. `keys` and `resize` go to the worker in the run's `worker_id`, whatever the run's status. The worker closes it
when the task is closed or stopped, after an hour with nothing in it (`WORKER_CLAUDE_IDLE_CLOSE_MS`), when it keeps
more than four (`WORKER_CLAUDE_MAX_KEPT_SESSIONS`, the one kept longest goes), and when it stops
([workers.md](workers.md)).

When a later run of the same task takes the open terminal over, the worker posts under the new run's id. The new
run's buffer then starts with the older run's (Claude Code redraws only what changes), and the older run's streams
end. Attach to the task's latest `claude` run.

## When a stream ends

- the worker said Claude Code exited (`POST /workers/runs/:runId/terminal/closed`);
- a later run of the task took the terminal over;
- the terminal printed nothing for 2 hours: its buffer is dropped (`TERMINAL_DEFAULTS.dropAfterQuietMs`), a backstop
  for a worker that never said;
- the app stops.

`Run.terminalOpen` says whether a run's terminal is open: true from its first output until one of those.

The buffers and `terminalOpen` are in the app's memory: a restart empties them, so no terminal is open until its
worker posts output again, and the app runs as one process.

## Where the app offers it

The Machines page (Settings, Machines) lists each worker's running runs with their `terminalOpen`, read again every
5 s. A running `claude` run whose terminal is open gets an **Attach** button, which opens the terminal in a dialog.
The dialog stays on that run after it ends, and moves to a later run of the task that takes the terminal over once
the page reads it.

A terminal kept open after its run, waiting for the task's next one, has no running run, so the page doesn't show it:
reach it through the doors above with the run's id.

## The worker's side

The worker posts the terminal's bytes to `POST /workers/runs/:runId/terminal` ([workers.md](workers.md)), which takes
them for any run the app has, open or finished.
