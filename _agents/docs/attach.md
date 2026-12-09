# Attach: `/runs/:runId/*`

A `claude` run is Claude Code in a terminal on the worker's machine. Attach shows that terminal live and types into
it. Three doors, no auth: use them only on a network you trust.

| Door | Answers |
| --- | --- |
| `GET /runs/:runId/terminal` | SSE. Each event's `data` is one base64 chunk of raw terminal bytes, in order. The run's last 256 KiB come first, then each chunk as the worker posts it. `: ping` every 15 s. 404 for a run the app doesn't have. |
| `POST /runs/:runId/keys` | `{ "data": "<base64>" }`: raw keystrokes, sent to the run's worker as a channel `keys` message. 204; 400 for a body that isn't that; 404 for an unknown run; 409 while its worker is offline. |
| `POST /runs/:runId/resize` | `{ "cols": 120, "rows": 40 }` (positive integers), sent as a channel `resize` message. Answers as `keys` does. |

`keys` and `resize` bodies are JSON, up to 64 KB.

## A terminal outlives its run

Each door takes a finished run too. A run that ends `needs_you` leaves Claude Code open on its worker for 10 minutes,
waiting for a person, and its output still arrives under that run's id; keys and resizes for that id still reach it.
`keys` and `resize` go to the worker in the run's `worker_id`, whatever the run's status.

When a later run of the same task takes the open terminal over, the worker posts under the new run's id. The new
run's buffer then starts with the older run's (Claude Code redraws only what changes), and the older run's streams
end. Attach to the task's latest `claude` run.

## When a stream ends

- a later run of the task took the terminal over;
- the terminal printed nothing for 30 minutes: its buffer is dropped (`TERMINAL_DEFAULTS.dropAfterQuietMs`);
- the app stops.

Nothing says when Claude Code exits: the stream goes quiet. A run's status says whether its terminal can still be
there: `running`, or `needs_you` ended less than 10 minutes ago.

The buffers are in the app's memory: a restart empties them, and the app runs as one process.

## The worker's side

The worker posts the terminal's bytes to `POST /workers/runs/:runId/terminal` ([workers.md](workers.md)), which takes
them for any run the app has, open or finished.
