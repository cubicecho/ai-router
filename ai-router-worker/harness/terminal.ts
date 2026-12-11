/**
 * A run's terminal on its way to the app: the pty module the terminal harnesses run their program in, and the stream
 * that posts its output to the terminal doors in batches.
 *
 * node-pty is a native module: it is loaded only when a terminal is first opened.
 */
import type { Delivery } from '../doors.ts';

/** The terminal doors a stream posts to. */
export interface TerminalDoors {
  /** Posts a run's terminal output to the app. */
  postTerminal: (runId: string, bytes: Uint8Array) => Promise<Delivery>;
  /** Tells the app a run's terminal closed. */
  postTerminalClosed: (runId: string) => Promise<Delivery>;
}

/** How a stream batches its output. */
export interface TerminalBatching {
  /** How long a run's terminal output waits for more before it is posted. */
  terminalFlushMs: number;
  /** The most terminal output posted in one request. */
  terminalChunkBytes: number;
}

/** A run's terminal output on its way to the app, in batches. */
export interface TerminalStream {
  /**
   * Queues output.
   *
   * @param data - What the terminal wrote.
   */
  write(data: string): void;
  /**
   * Sends what is queued, then sends later output as another run's.
   *
   * @param runId - The run that output belongs to from now on.
   */
  retarget(runId: string): void;
  /** Sends what is queued. */
  flush(): void;
  /**
   * Sends what is queued, then tells the app the terminal closed, under the run its output went to last.
   *
   * @returns Resolves once both are sent, or given up.
   */
  close(): Promise<void>;
}

/** node-pty, loaded once, the first time a terminal opens. */
let ptyModule: Promise<typeof import('node-pty')> | undefined;

/**
 * Loads node-pty.
 *
 * @returns The module.
 */
export function loadPty(): Promise<typeof import('node-pty')> {
  ptyModule ??= import('node-pty');
  return ptyModule;
}

/**
 * Makes a run's terminal output stream.
 *
 * @param runId - The run the first output belongs to.
 * @param doors - Post a chunk, and say the terminal closed.
 * @param settings - The batch's wait and size.
 * @returns The stream.
 */
export function createTerminalStream(runId: string, doors: TerminalDoors, settings: TerminalBatching): TerminalStream {
  let target = runId;
  let queued: Buffer[] = [];
  let size = 0;
  let timer: NodeJS.Timeout | undefined;
  let sending = Promise.resolve();

  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (size === 0) {
      return;
    }
    const bytes = Buffer.concat(queued);
    queued = [];
    size = 0;
    const to = target;
    // One after another, so the attached terminal sees the bytes in order.
    for (let start = 0; start < bytes.length; start += settings.terminalChunkBytes) {
      const chunk = bytes.subarray(start, start + settings.terminalChunkBytes);
      sending = sending.then(async () => {
        await doors.postTerminal(to, chunk);
      });
    }
  };

  return {
    write: (data) => {
      const bytes = Buffer.from(data, 'utf8');
      queued.push(bytes);
      size += bytes.length;
      if (size >= settings.terminalChunkBytes) {
        flush();
      } else if (timer === undefined) {
        timer = setTimeout(flush, settings.terminalFlushMs);
      }
    },
    retarget: (next) => {
      flush();
      target = next;
    },
    flush,
    close: () => {
      flush();
      const last = target;
      sending = sending.then(async () => {
        await doors.postTerminalClosed(last);
      });
      return sending;
    },
  };
}
