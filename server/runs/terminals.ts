import type { TerminalSettings } from '../defaults.ts';

/** Someone attached to a run's terminal. */
export interface TerminalFollower {
  /**
   * Told each chunk the terminal printed, in order: first what the buffer holds, then each live one.
   *
   * @param bytes - The chunk.
   */
  data(bytes: Uint8Array): void;
  /**
   * Told the terminal is gone from here: its worker said it closed, a later run of the task took it over, it went
   * quiet, or the app stops.
   */
  end(): void;
}

/** Told that a task's terminal opened or closed, so its page can show or hide Attach. */
export type TerminalOpenListener = (taskId: string) => void;

/**
 * The last output of each run's terminal, kept for whoever attaches next, and the people attached now.
 *
 * @remarks
 * In memory, so one process, as the live bus and the worker registry are. A run's terminal is open from its first
 * output until its worker says it closed, a later run of the task takes it over, or it has been quiet for
 * `dropAfterQuietMs`; its buffer goes and its followers are ended then. After a restart none is open until a worker
 * posts output again.
 */
export interface TerminalBuffers {
  /**
   * Takes a chunk a run's terminal printed: keeps it and tells the run's followers. The first chunk of a run whose
   * task had another run's terminal here takes that terminal over: the new run's buffer starts with the older run's
   * output, and the older run's followers are ended.
   *
   * @param runId - The run whose id the worker posted it under.
   * @param taskId - The run's task.
   * @param bytes - The chunk.
   */
  write(runId: string, taskId: string, bytes: Uint8Array): void;
  /**
   * Attaches someone to a run's terminal: they are told what the buffer holds now, then each live chunk.
   *
   * @param runId - The run.
   * @param follower - Who.
   * @returns What detaches them.
   */
  follow(runId: string, follower: TerminalFollower): () => void;
  /**
   * Closes a run's terminal, as its worker said: its followers are ended and its buffer dropped.
   *
   * @param runId - The run.
   */
  close(runId: string): void;
  /**
   * Whether a run's terminal is open here: it printed, and nothing has closed it since.
   *
   * @param runId - The run.
   * @returns True while it is.
   */
  isOpen(runId: string): boolean;
  /** Ends every follower and drops every buffer, at shutdown. */
  stop(): void;
}

/** One run's terminal, as kept here. */
interface Terminal {
  /** Its task, once a chunk said it. */
  taskId: string | undefined;
  /** Whether it printed: one only followed so far is not open. */
  isOpen: boolean;
  /** Its newest output, oldest first, at most `bufferBytes` in all. */
  chunks: Uint8Array[];
  size: number;
  followers: Set<TerminalFollower>;
  /** Drops it once it has been quiet long enough. */
  quiet: NodeJS.Timeout | undefined;
}

/**
 * Builds the buffers, with no terminal kept.
 *
 * @param settings - How much a buffer keeps, and how long a quiet one is kept.
 * @param onOpenChange - Told each time a task's terminal opens or closes.
 * @returns The buffers.
 */
export function createTerminalBuffers(
  settings: Pick<TerminalSettings, 'bufferBytes' | 'dropAfterQuietMs'>,
  onOpenChange: TerminalOpenListener = () => undefined,
): TerminalBuffers {
  const terminals = new Map<string, Terminal>();
  /** The run whose terminal each task has here now. */
  const runOfTask = new Map<string, string>();

  /** Drops a run's terminal; `isTold` says whether to tell the listener, when it was open. */
  const drop = (runId: string, isTold: boolean): void => {
    const terminal = terminals.get(runId);
    if (terminal === undefined) {
      return;
    }
    clearTimeout(terminal.quiet);
    terminals.delete(runId);
    if (terminal.taskId !== undefined && runOfTask.get(terminal.taskId) === runId) {
      runOfTask.delete(terminal.taskId);
    }
    for (const follower of terminal.followers) {
      follower.end();
    }
    if (isTold && terminal.isOpen && terminal.taskId !== undefined) {
      onOpenChange(terminal.taskId);
    }
  };

  const keepAwake = (runId: string, terminal: Terminal): void => {
    clearTimeout(terminal.quiet);
    terminal.quiet = setTimeout(() => drop(runId, true), settings.dropAfterQuietMs);
    // A quiet buffer never holds the process open on its own.
    terminal.quiet.unref();
  };

  const terminalOf = (runId: string): Terminal => {
    const known = terminals.get(runId);
    if (known !== undefined) {
      return known;
    }
    const terminal: Terminal = {
      taskId: undefined,
      isOpen: false,
      chunks: [],
      size: 0,
      followers: new Set(),
      quiet: undefined,
    };
    terminals.set(runId, terminal);
    keepAwake(runId, terminal);
    return terminal;
  };

  const append = (terminal: Terminal, bytes: Uint8Array): void => {
    terminal.chunks.push(bytes);
    terminal.size += bytes.length;
    let oldest = terminal.chunks[0];
    while (oldest !== undefined && terminal.size - oldest.length >= settings.bufferBytes) {
      terminal.chunks.shift();
      terminal.size -= oldest.length;
      oldest = terminal.chunks[0];
    }
    if (oldest !== undefined && terminal.size > settings.bufferBytes) {
      const excess = terminal.size - settings.bufferBytes;
      terminal.chunks[0] = oldest.subarray(excess);
      terminal.size -= excess;
    }
  };

  const takeOver = (runId: string, taskId: string, terminal: Terminal): void => {
    terminal.taskId = taskId;
    const olderRunId = runOfTask.get(taskId);
    runOfTask.set(taskId, runId);
    const older = olderRunId === undefined ? undefined : terminals.get(olderRunId);
    if (olderRunId === undefined || older === undefined) {
      return;
    }
    // Claude Code redraws only what changes, so the new run's screen starts from the older run's.
    for (const chunk of older.chunks) {
      append(terminal, chunk);
    }
    // The new run's terminal opening tells the listener for both.
    drop(olderRunId, false);
  };

  return {
    write: (runId, taskId, bytes) => {
      const terminal = terminalOf(runId);
      if (terminal.taskId === undefined) {
        takeOver(runId, taskId, terminal);
      }
      append(terminal, bytes);
      keepAwake(runId, terminal);
      for (const follower of terminal.followers) {
        follower.data(bytes);
      }
      if (!terminal.isOpen) {
        terminal.isOpen = true;
        onOpenChange(taskId);
      }
    },
    follow: (runId, follower) => {
      const terminal = terminalOf(runId);
      // Replayed and added in one go, so no chunk falls between the two.
      for (const chunk of terminal.chunks) {
        follower.data(chunk);
      }
      terminal.followers.add(follower);
      return () => {
        terminal.followers.delete(follower);
      };
    },
    close: (runId) => drop(runId, true),
    isOpen: (runId) => terminals.get(runId)?.isOpen === true,
    stop: () => {
      for (const runId of [...terminals.keys()]) {
        drop(runId, false);
      }
    },
  };
}
