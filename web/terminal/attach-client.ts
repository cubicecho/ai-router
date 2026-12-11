import { readFrames } from '@/lib/sse';

// Attach's client: the doors under `/runs/:runId` that carry a run's terminal to the browser and a person's keys and
// size back. Pure over the `fetch` it is handed, so it is tested without a browser or a server.

/** Where the doors are. */
const RUNS_PATH = '/runs';

/** What a door answered, as the dialog reads it. */
export const AttachAnswer = {
  Ok: 'ok',
  /** 404: the app does not know the run. */
  UnknownRun: 'unknown-run',
  /** 409: the worker that ran it is offline. */
  WorkerOffline: 'worker-offline',
  /** Anything else, or no answer. */
  Failed: 'failed',
} as const;
export type AttachAnswer = (typeof AttachAnswer)[keyof typeof AttachAnswer];

/** What each answer but `ok` tells the person. */
export const ATTACH_ANSWER_MESSAGES: Readonly<Record<Exclude<AttachAnswer, 'ok'>, string>> = {
  [AttachAnswer.UnknownRun]: 'The app no longer knows this run. Its terminal may have been closed.',
  [AttachAnswer.WorkerOffline]: 'The worker that ran this is offline, so nothing reaches its terminal.',
  [AttachAnswer.Failed]: "The app didn't take that. Try again.",
};

/** HTTP statuses the doors answer with. */
const HttpStatus = {
  /** The first success. */
  Ok: 200,
  /** The first status past the successes. */
  Redirect: 300,
  NotFound: 404,
  Conflict: 409,
} as const;

/** The part of `fetch` the client uses. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * The address of one of a run's doors.
 *
 * @param runId - The run.
 * @param door - `terminal`, `keys` or `resize`.
 * @returns The path, on the app's own origin.
 */
export function runDoor(runId: string, door: 'terminal' | 'keys' | 'resize'): string {
  return `${RUNS_PATH}/${encodeURIComponent(runId)}/${door}`;
}

/**
 * Reads a door's HTTP status.
 *
 * @param status - The status.
 * @returns What it means.
 */
export function answerOf(status: number): AttachAnswer {
  if (status >= HttpStatus.Ok && status < HttpStatus.Redirect) {
    return AttachAnswer.Ok;
  }
  if (status === HttpStatus.NotFound) {
    return AttachAnswer.UnknownRun;
  }
  return status === HttpStatus.Conflict ? AttachAnswer.WorkerOffline : AttachAnswer.Failed;
}

/**
 * Decodes one chunk of the terminal stream.
 *
 * @param base64 - An event's data.
 * @returns The raw bytes.
 */
export function decodeChunk(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Encodes what a person typed for the keys door: xterm hands over a string, the terminal wants its UTF-8 bytes.
 *
 * @param text - What `onData` gave.
 * @returns The bytes, base64.
 */
export function encodeKeys(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** Who hears a terminal. */
export interface TerminalHandlers {
  /** Each chunk of output, in order: the run's recent output first, then live. */
  onBytes: (bytes: Uint8Array) => void;
  /** The stream ended: the worker dropped the terminal, or the app stopped. */
  onEnd: () => void;
  /** It could not be followed: refused, or broken. Nothing is heard after it. */
  onError: (answer: AttachAnswer) => void;
}

/**
 * Follows a run's terminal over `GET /runs/:runId/terminal`.
 *
 * @param runId - The run.
 * @param handlers - Who hears it.
 * @param fetchImpl - The fetch to use.
 * @returns A function that stops following; nothing is heard after it.
 */
export function followTerminal(runId: string, handlers: TerminalHandlers, fetchImpl: FetchLike): () => void {
  const controller = new AbortController();
  const follow = async (): Promise<AttachAnswer | null> => {
    const response = await fetchImpl(runDoor(runId, 'terminal'), {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    const answer = answerOf(response.status);
    if (answer !== AttachAnswer.Ok || response.body === null) {
      return answer === AttachAnswer.Ok ? AttachAnswer.Failed : answer;
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return null;
      }
      const read = readFrames(buffer + value);
      buffer = read.rest;
      for (const frame of read.frames) {
        // A stream already read ahead may still hold frames after a stop: they are not heard.
        if (controller.signal.aborted) {
          return null;
        }
        if (frame.data !== '') {
          handlers.onBytes(decodeChunk(frame.data));
        }
      }
    }
  };
  follow().then(
    (answer) => {
      if (controller.signal.aborted) {
        return;
      }
      if (answer === null) {
        handlers.onEnd();
      } else {
        handlers.onError(answer);
      }
    },
    () => {
      if (!controller.signal.aborted) {
        handlers.onError(AttachAnswer.Failed);
      }
    },
  );
  return () => controller.abort();
}

/**
 * Posts JSON to one of a run's doors.
 *
 * @param url - The door.
 * @param body - What to send.
 * @param fetchImpl - The fetch to use.
 * @returns What it answered.
 */
async function post(url: string, body: unknown, fetchImpl: FetchLike): Promise<AttachAnswer> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return answerOf(response.status);
  } catch {
    return AttachAnswer.Failed;
  }
}

/**
 * Types into a run's terminal.
 *
 * @param runId - The run.
 * @param text - What xterm's `onData` gave.
 * @param fetchImpl - The fetch to use.
 * @returns What the door answered.
 */
export function sendKeys(runId: string, text: string, fetchImpl: FetchLike): Promise<AttachAnswer> {
  return post(runDoor(runId, 'keys'), { data: encodeKeys(text) }, fetchImpl);
}

/**
 * Tells a run's terminal its size.
 *
 * @param runId - The run.
 * @param size - Columns and rows.
 * @param fetchImpl - The fetch to use.
 * @returns What the door answered.
 */
export function sendResize(runId: string, size: TerminalSize, fetchImpl: FetchLike): Promise<AttachAnswer> {
  return post(runDoor(runId, 'resize'), size, fetchImpl);
}

/** A terminal's size in characters. */
export interface TerminalSize {
  cols: number;
  rows: number;
}

/** The smallest terminal worth sending: anything less is a box still being laid out. */
const MIN_SIZE: TerminalSize = { cols: 20, rows: 5 };

/**
 * How many characters fit in a box.
 *
 * @param box - The box's inner size, in pixels.
 * @param box.width - Its width.
 * @param box.height - Its height.
 * @param cell - One character's size, in pixels.
 * @param cell.width - Its width.
 * @param cell.height - Its height.
 * @returns The columns and rows, never less than a small terminal.
 */
export function fitSize(box: { width: number; height: number }, cell: { width: number; height: number }): TerminalSize {
  if (cell.width <= 0 || cell.height <= 0) {
    return MIN_SIZE;
  }
  return {
    cols: Math.max(MIN_SIZE.cols, Math.floor(box.width / cell.width)),
    rows: Math.max(MIN_SIZE.rows, Math.floor(box.height / cell.height)),
  };
}

/** A run, as far as Attach reads it. */
export interface AttachableRun {
  harness: string;
  /** The run's status, as served. */
  status: string;
  /** Whether its terminal is still open on its worker, as the app last heard. */
  terminalOpen: boolean;
}

/** The harnesses whose runs have a terminal Attach reaches. */
export const TerminalHarness = {
  /** Claude Code runs in its terminal, which the worker keeps open between the task's runs. */
  Claude: 'claude',
  /** opencode's TUI, which the worker opens on the run's session at the first size or keys Attach sends. */
  OpenCode: 'opencode',
} as const;
export type TerminalHarness = (typeof TerminalHarness)[keyof typeof TerminalHarness];

/** The status of a run that is going. */
const RUNNING = 'running';

/**
 * Whether a harness's runs have a terminal Attach reaches.
 *
 * @param harness - The harness.
 * @returns Whether it is one.
 */
function hasTerminal(harness: string): harness is TerminalHarness {
  return Object.values(TerminalHarness).some((name) => name === harness);
}

/**
 * Whether the Machines page offers Attach on a run: one whose terminal is still open, running or kept open after the
 * run for the task's next one, or an `opencode` run that is going, whose TUI the worker opens once Attach sends its
 * size.
 *
 * @param run - The run.
 * @returns Whether to show Attach.
 */
export function canAttach(run: AttachableRun | undefined): boolean {
  if (run === undefined || !hasTerminal(run.harness)) {
    return false;
  }
  return run.terminalOpen || (run.harness === TerminalHarness.OpenCode && run.status === RUNNING);
}

/**
 * What a run's terminal is called, for the Attach button and dialog.
 *
 * @param harness - The run's harness.
 * @returns "opencode" for an opencode run, otherwise "Claude Code".
 */
export function terminalNameOf(harness: string): string {
  return harness === TerminalHarness.OpenCode ? 'opencode' : 'Claude Code';
}
