/**
 * The `opencode` harness: opencode's agent, driven over the HTTP API of the `opencode serve` the worker runs.
 *
 * @remarks
 * Each task has a folder of its own under the worker's root, `tasks/<taskId>`, which is its session's location. The
 * worker writes an `opencode.jsonc` there with the router's `/v1` as the provider, the workspace's MCP door as the
 * only MCP server, and the run agent with the run's system prompt; the server's own config denies every built-in tool,
 * and its system plugin sends that prompt in place of opencode's (`opencode-server.ts`, `opencode-plugin/`). A run:
 *
 * - resumes the task's session, or makes one in the folder, on the run agent;
 * - answers a question the last run ended on with the newest message, or prompts it (the whole conversation, when the
 *   session is new);
 * - follows the session's events into run events, and ends on `session.execution.succeeded` (`idle`), a form or a
 *   permission request (`needs_you`), or a failure.
 *
 * Steering is a prompt delivered as `steer`; a stop interrupts the session and empties its inbox. Someone who attaches
 * gets `opencode --server <url> --session <id>` in a pty, opened at their first resize or keys while a run goes. Like a
 * `claude` terminal it is kept open after the run, for Attach and the task's next run, which takes it over. It is
 * closed when the app releases it, when it has waited `idleCloseMs`, when more than `maxKeptSessions` wait (the one
 * that waited longest goes), when the task's next run is in another session, and when the server or the worker stops.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, RunEventKind } from '@cubicecho/agent-core';
import type { McpServerConfig } from '@cubicecho/agent-mcp-pool/servers';
import type { IPty } from 'node-pty';
import { type Assignment, type ChatMessage, type RunFinish, RunOutcome, type RunUsage } from '../../protocol/worker.ts';
import type { OpenCodeHarnessSettings } from '../defaults.ts';
import type { HarnessReport, HarnessRun } from './harness.ts';
import {
  addTokens,
  chatMessagesOf,
  fieldOf,
  formQuestion,
  listOf,
  QUESTION_FORM,
  runEventsOf,
  stringOf,
  taskConfig,
} from './opencode-messages.ts';
import {
  createOpenCodeSupervisor,
  locationQuery,
  type OpenCodeEvent,
  OpenCodeRequestError,
  type OpenCodeServer,
  PROVIDER_ID,
  RUN_AGENT,
} from './opencode-server.ts';
import { promptOf } from './prompt.ts';
import { createTerminalStream, loadPty, type TerminalDoors, type TerminalStream } from './terminal.ts';

/** A task id that is safe as a folder name. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
/** The status of a session that isn't there. */
const NOT_FOUND = 404;
/** How a steering prompt is delivered: at the next step of the turn going on. */
const STEER = 'steer';

/** What the harness is built with. */
export interface OpenCodeHarnessOptions extends TerminalDoors {
  /** The `opencode` executable. */
  command: string;
  /** The worker's root: task folders go under `tasks/`, the server's own under `.opencode/`. */
  root: string;
  /** The worker's own MCP servers, put in each task's config beside the workspace's door. */
  localServers: readonly McpServerConfig[];
  /** How long `opencode serve` gets after SIGTERM before it is killed. */
  killGraceMs: number;
  settings: OpenCodeHarnessSettings;
}

/** The `opencode` harness: the worker's `opencode serve`, and the runs on it. */
export interface OpenCodeHarness {
  /**
   * Starts a run.
   *
   * @param assignment - The run.
   * @param report - Hears its events and its end.
   * @returns The run.
   */
  start(assignment: Assignment, report: HarnessReport): HarnessRun;
  /**
   * Types an attached person's keys into the terminal that serves, or served, a run; a running one's is opened first.
   *
   * @param runId - The run.
   * @param data - The keys.
   * @returns False when no terminal here serves the run, and it isn't running.
   */
  keys(runId: string, data: Buffer): boolean;
  /**
   * Resizes the terminal that serves, or served, a run; a running one's is opened first.
   *
   * @param runId - The run.
   * @param cols - Columns.
   * @param rows - Rows.
   * @returns False when no terminal here serves the run, and it isn't running.
   */
  resize(runId: string, cols: number, rows: number): boolean;
  /**
   * Closes the terminal a finished run left open, unless a later run of its task is in it now.
   *
   * @param runId - The finished run.
   * @returns False when there is none to close.
   */
  release(runId: string): boolean;
  /**
   * Closes every terminal and stops the server, and with it every run on it.
   *
   * @returns Resolves once the server has exited and the app was told each terminal closed.
   */
  stop(): Promise<void>;
}

/** The TUI on a task's session, a second client of it: opened by someone attaching, kept between the task's runs. */
interface Terminal {
  taskId: string;
  sessionId: string;
  /** The server it is a client of. */
  server: OpenCodeServer;
  /** Undefined until node-pty is loaded and the TUI spawned. */
  pty: IPty | undefined;
  stream: TerminalStream;
  /** Keys typed before the TUI started. */
  pending: Buffer[];
  /** Every run it served, so an attached person's keys still reach it after the run ended. */
  runIds: Set<string>;
  /** The run in it now; none while it is kept open for the task's next run. */
  run: DrivenRun | undefined;
  /** When it was last left with no run in it, or last typed into then, by `performance.now()`. */
  idleSince: number;
  isClosing: boolean;
  isExited: boolean;
  /** Resolves once it has exited, or never started, and the app was told it closed. */
  closed: Promise<void>;
  markClosed: () => void;
  timers: { idleClose?: NodeJS.Timeout; kill?: NodeJS.Timeout };
}

/** A run the harness is driving. */
interface DrivenRun {
  assignment: Assignment;
  report: HarnessReport;
  server: OpenCodeServer | undefined;
  sessionId: string | undefined;
  /** The ids of the prompts this run sent from the task's conversation, which the app already has. */
  prompts: Set<string>;
  /** The ids of the steering prompts it sent. */
  steering: Map<string, string>;
  /** Steering text that came before the session was ready. */
  pendingInput: string[];
  /** The newest message of the session before the run, so its finish takes only what came after. */
  before: string | undefined;
  names: Map<string, string>;
  usage: RunUsage | undefined;
  isStopped: boolean;
  /** Whether its outcome is decided and its messages are being read. */
  isFinishing: boolean;
  isEnded: boolean;
  /** Stops hearing the session's events and the server's exit. */
  unlisten: Array<() => void>;
  stopTimer: NodeJS.Timeout | undefined;
}

/**
 * Writes a task's config when it changed.
 *
 * @param folder - The task's folder.
 * @param assignment - The run.
 * @param localServers - The worker's own servers.
 * @returns Whether a file was there before and is now different, so the server must reload it.
 */
function writeTaskConfig(folder: string, assignment: Assignment, localServers: readonly McpServerConfig[]): boolean {
  const path = join(folder, 'opencode.jsonc');
  const wanted = `${JSON.stringify(taskConfig(assignment, localServers), null, 2)}\n`;
  let had: string | undefined;
  try {
    had = readFileSync(path, 'utf8');
  } catch {
    had = undefined;
  }
  if (had === wanted) {
    return false;
  }
  writeFileSync(path, wanted);
  return had !== undefined;
}

/**
 * Builds the `opencode` harness.
 *
 * @param options - The executable, the root, the terminal doors, the kill grace and the settings.
 * @returns The harness.
 */
export function createOpenCodeHarness(options: OpenCodeHarnessOptions): OpenCodeHarness {
  const { command, root, localServers, killGraceMs, settings } = options;
  const supervisor = createOpenCodeSupervisor({
    command,
    root,
    localServers: localServers.map((server) => server.id),
    readyTimeoutMs: settings.readyTimeoutMs,
    killGraceMs,
  });
  const runs = new Map<string, DrivenRun>();
  /** The open terminals, by task. */
  const terminals = new Map<string, Terminal>();
  /** The servers whose exit already closes their terminals. */
  const watched = new WeakSet<OpenCodeServer>();

  const terminalOfRun = (runId: string): Terminal | undefined =>
    [...terminals.values()].find((terminal) => terminal.runIds.has(runId));

  /** Closes a terminal: the TUI is asked to quit, then killed after the grace; one not spawned yet never is. */
  const closeTerminal = (terminal: Terminal, why: string): void => {
    if (terminal.isClosing || terminal.isExited) {
      return;
    }
    terminal.isClosing = true;
    clearTimeout(terminal.timers.idleClose);
    if (why !== '') {
      console.log(`[ai-router-worker] task ${terminal.taskId}: ${why}; closing opencode's terminal`);
    }
    const { pty } = terminal;
    if (pty === undefined) {
      return;
    }
    pty.kill('SIGTERM');
    terminal.timers.kill = setTimeout(() => {
      if (!terminal.isExited) {
        pty.kill('SIGKILL');
      }
    }, killGraceMs);
    terminal.timers.kill.unref();
  };

  /** Marks a terminal gone: tells the app it closed and forgets it. */
  const forget = (terminal: Terminal): void => {
    terminal.isExited = true;
    clearTimeout(terminal.timers.idleClose);
    clearTimeout(terminal.timers.kill);
    if (terminals.get(terminal.taskId) === terminal) {
      terminals.delete(terminal.taskId);
    }
    void terminal.stream.close().then(terminal.markClosed);
  };

  /** Starts, or starts again, the wait after which a terminal with no run in it is closed. */
  const waitIdle = (terminal: Terminal): void => {
    clearTimeout(terminal.timers.idleClose);
    terminal.idleSince = performance.now();
    terminal.timers.idleClose = setTimeout(
      () => closeTerminal(terminal, `the terminal waited ${settings.idleCloseMs} ms`),
      settings.idleCloseMs,
    );
    terminal.timers.idleClose.unref();
  };

  /** Keeps a terminal open for its task's next run; one more than the cap closes the one that has waited longest. */
  const keep = (terminal: Terminal): void => {
    terminal.run = undefined;
    waitIdle(terminal);
    const kept = [...terminals.values()].filter((held) => held.run === undefined && !held.isClosing && !held.isExited);
    if (kept.length <= settings.maxKeptSessions) {
      return;
    }
    const longest = kept.reduce((oldest, held) => (held.idleSince < oldest.idleSince ? held : oldest));
    closeTerminal(longest, `more than ${settings.maxKeptSessions} opencode terminals kept`);
  };

  /** Hands a kept terminal to its task's next run: its output goes to that run from now on. */
  const bind = (terminal: Terminal, run: DrivenRun): void => {
    const { runId } = run.assignment;
    clearTimeout(terminal.timers.idleClose);
    terminal.run = run;
    terminal.runIds.add(runId);
    terminal.stream.retarget(runId);
  };

  /** Ends a run once: stops listening, keeps its terminal for the task's next run, and tells the host. */
  const end = (run: DrivenRun, finish: RunFinish | undefined, why: string): void => {
    if (run.isEnded) {
      return;
    }
    run.isEnded = true;
    clearTimeout(run.stopTimer);
    for (const unlisten of run.unlisten.splice(0)) {
      unlisten();
    }
    const terminal = terminals.get(run.assignment.taskId);
    if (terminal?.run === run) {
      keep(terminal);
    }
    runs.delete(run.assignment.runId);
    run.report.end(finish, why);
  };

  /** Reads the session's messages after the run's start, oldest first. */
  const messagesAfter = async (run: DrivenRun, server: OpenCodeServer, sessionId: string): Promise<unknown[]> => {
    const found: unknown[] = [];
    let cursor: string | undefined;
    do {
      // The first page sets the order; a cursor carries it, and opencode refuses both together.
      const query =
        cursor === undefined
          ? `order=desc&limit=${settings.messagePageSize}`
          : `limit=${settings.messagePageSize}&cursor=${encodeURIComponent(cursor)}`;
      const page = await server.request('GET', `/api/session/${sessionId}/message?${query}`);
      for (const message of listOf(page, 'data')) {
        if (stringOf(message, 'id') === run.before) {
          return found.reverse();
        }
        found.push(message);
      }
      const next = stringOf(fieldOf(page, 'cursor'), 'next');
      cursor = next === '' || listOf(page, 'data').length === 0 ? undefined : next;
    } while (cursor !== undefined);
    return found.reverse();
  };

  /** Finishes a run with an outcome, its messages read from the session. */
  const finish = (run: DrivenRun, outcome: RunOutcome, said: string, error?: string): void => {
    const { server, sessionId } = run;
    if (run.isEnded || run.isFinishing || server === undefined || sessionId === undefined) {
      return;
    }
    run.isFinishing = true;
    // Hear nothing more: the finish is decided.
    for (const unlisten of run.unlisten.splice(0)) {
      unlisten();
    }
    void messagesAfter(run, server, sessionId)
      .then((messages) => chatMessagesOf(messages, run.prompts))
      .catch((failure) => {
        console.warn(
          `[ai-router-worker] run ${run.assignment.runId}: could not read opencode's messages: ${errorMessage(failure)}`,
        );
        return [] as ChatMessage[];
      })
      .then((messages) => {
        const added: ChatMessage[] = said === '' ? messages : [...messages, { role: 'assistant', content: said }];
        if (run.usage !== undefined) {
          run.report.event({ kind: RunEventKind.Usage, usage: run.usage });
        }
        end(
          run,
          {
            outcome,
            ...(error === undefined ? {} : { error }),
            messages: added,
            ...(run.usage === undefined ? {} : { usage: run.usage }),
            harnessSession: sessionId,
          },
          '',
        );
      });
  };

  const onEvent = (run: DrivenRun, event: OpenCodeEvent): void => {
    for (const mapped of runEventsOf(event, run.names)) {
      run.report.event(mapped);
    }
    const { data } = event;
    switch (event.type) {
      case 'session.step.ended':
      case 'session.step.failed':
        if (fieldOf(data, 'tokens') !== undefined) {
          run.usage = addTokens(run.usage, data.tokens);
        }
        break;
      case 'session.inbox.delivered': {
        const text = run.steering.get(stringOf(data, 'inboxID'));
        if (text !== undefined) {
          run.report.event({ kind: RunEventKind.Input, text });
        }
        break;
      }
      case 'session.execution.succeeded':
        finish(run, RunOutcome.Idle, '');
        break;
      case 'session.execution.failed':
        finish(run, RunOutcome.Failed, '', stringOf(data.error, 'message') || 'opencode failed the turn');
        break;
      case 'session.execution.interrupted':
        if (run.isStopped) {
          end(run, undefined, 'opencode interrupted the session');
        } else {
          finish(run, RunOutcome.Failed, '', `opencode interrupted the session (${stringOf(data, 'reason')})`);
        }
        break;
      case 'form.created':
        finish(run, RunOutcome.NeedsYou, formQuestion(data.form));
        break;
      case 'permission.asked': {
        const message = stringOf(data, 'message');
        const asked = `opencode asks to use ${stringOf(data, 'action')}${message === '' ? '' : `: ${message}`}`;
        finish(run, RunOutcome.NeedsYou, asked);
        break;
      }
      default:
        break;
    }
  };

  /** Sends steering text to the run's session. */
  const steer = async (run: DrivenRun, text: string): Promise<void> => {
    const { server, sessionId } = run;
    if (server === undefined || sessionId === undefined) {
      run.pendingInput.push(text);
      return;
    }
    const sent = await server.request('POST', `/api/session/${sessionId}/prompt`, { text, delivery: STEER });
    run.steering.set(stringOf(fieldOf(sent, 'data'), 'id'), text);
  };

  /** Resumes the task's session, or makes one in its folder, on the run agent and the run's model. */
  const openSession = async (server: OpenCodeServer, assignment: Assignment, folder: string): Promise<string> => {
    const model = { providerID: PROVIDER_ID, id: assignment.model };
    if (assignment.harnessSession !== null) {
      try {
        await server.request('GET', `/api/session/${assignment.harnessSession}`);
        await server.request('POST', `/api/session/${assignment.harnessSession}/agent`, { agent: RUN_AGENT });
        await server.request('POST', `/api/session/${assignment.harnessSession}/model`, { model });
        return assignment.harnessSession;
      } catch (error) {
        const isGone = error instanceof OpenCodeRequestError && error.status === NOT_FOUND;
        if (!isGone) {
          throw error;
        }
        console.warn(
          `[ai-router-worker] task ${assignment.taskId}: opencode has no session ${assignment.harnessSession}; making one`,
        );
      }
    }
    const created = await server.request('POST', '/api/session', {
      location: { directory: folder },
      agent: RUN_AGENT,
      model,
    });
    return stringOf(fieldOf(created, 'data'), 'id');
  };

  /**
   * Answers what the session still waits on from the last run: a question with the newest message, anything else
   * refused with it.
   *
   * @returns Whether a question was answered, so the turn goes on without a prompt.
   */
  const answerPending = async (server: OpenCodeServer, sessionId: string, text: string): Promise<boolean> => {
    let isAnswered = false;
    const forms = listOf(await server.request('GET', `/api/session/${sessionId}/form`), 'data');
    for (const form of forms) {
      const formId = stringOf(form, 'id');
      if (stringOf(fieldOf(form, 'metadata'), 'kind') === QUESTION_FORM) {
        const answer = Object.fromEntries(
          listOf(form, 'fields').map((field) => [
            stringOf(field, 'key'),
            stringOf(field, 'type') === 'array' ? [text] : text,
          ]),
        );
        await server.request('POST', `/api/session/${sessionId}/form/${formId}/reply`, { answer });
        isAnswered = true;
      } else {
        await server.request('DELETE', `/api/session/${sessionId}/form/${formId}?message=${encodeURIComponent(text)}`);
      }
    }
    const asked = listOf(await server.request('GET', `/api/session/${sessionId}/permission`), 'data');
    for (const permission of asked) {
      await server.request('POST', `/api/session/${sessionId}/permission/${stringOf(permission, 'id')}/reply`, {
        decision: 'reject',
        message: text,
      });
      isAnswered = true;
    }
    return isAnswered;
  };

  const begin = async (run: DrivenRun): Promise<void> => {
    const { assignment } = run;
    if (!SAFE_ID.test(assignment.taskId)) {
      end(run, undefined, `the task id ${JSON.stringify(assignment.taskId)} can't name a folder`);
      return;
    }
    const server = await supervisor.ready();
    if (run.isStopped) {
      end(run, undefined, 'stopped before opencode started the run');
      return;
    }
    run.unlisten.push(server.onExit((why) => end(run, undefined, `${why} before the run finished`)));
    if (!watched.has(server)) {
      watched.add(server);
      server.onExit(() => {
        for (const terminal of terminals.values()) {
          if (terminal.server === server) {
            closeTerminal(terminal, 'opencode serve stopped');
          }
        }
      });
    }
    const folder = join(root, 'tasks', assignment.taskId);
    mkdirSync(folder, { recursive: true });
    if (writeTaskConfig(folder, assignment, localServers)) {
      await server.request('POST', `/api/location/reload?${locationQuery(folder)}`);
    }
    const sessionId = await openSession(server, assignment, folder);
    run.unlisten.push(server.listen(sessionId, (event) => onEvent(run, event)));
    const newest = listOf(await server.request('GET', `/api/session/${sessionId}/message?order=desc&limit=1`), 'data');
    run.before = newest.length === 0 ? undefined : stringOf(newest[0], 'id');
    run.server = server;
    run.sessionId = sessionId;
    const held = terminals.get(assignment.taskId);
    if (held !== undefined && held.sessionId === sessionId && held.server === server) {
      bind(held, run);
    } else if (held !== undefined) {
      closeTerminal(held, 'its task is in another session');
    }
    if (run.isStopped) {
      end(run, undefined, 'stopped before opencode started the run');
      return;
    }
    const prompt = promptOf(assignment);
    const isAnswered = assignment.harnessSession === sessionId && (await answerPending(server, sessionId, prompt));
    if (!isAnswered) {
      const sent = await server.request('POST', `/api/session/${sessionId}/prompt`, { text: prompt });
      run.prompts.add(stringOf(fieldOf(sent, 'data'), 'id'));
    }
    console.log(`[ai-router-worker] run ${assignment.runId}: opencode session ${sessionId} in ${folder}`);
    for (const text of run.pendingInput.splice(0)) {
      await steer(run, text);
    }
  };

  /** Interrupts the run's session and empties its inbox, then waits for opencode to say it stopped. */
  const interrupt = async (run: DrivenRun): Promise<void> => {
    const { server, sessionId } = run;
    if (server === undefined || sessionId === undefined) {
      return;
    }
    run.stopTimer = setTimeout(
      () => end(run, undefined, 'opencode did not say the session stopped'),
      settings.interruptWaitMs,
    );
    const answer = await server.request('POST', `/api/session/${sessionId}/interrupt`);
    const inbox = listOf(await server.request('GET', `/api/session/${sessionId}/inbox`), 'data');
    for (const item of inbox) {
      await server.request('DELETE', `/api/session/${sessionId}/inbox/${stringOf(item, 'id')}`);
    }
    if (fieldOf(answer, 'interrupted') !== true) {
      end(run, undefined, 'stopped while opencode was not running the session');
    }
  };

  /** Opens a running run's terminal: the TUI on its session, in the task's folder. */
  const openTerminal = (run: DrivenRun, cols: number, rows: number): Terminal | undefined => {
    const { server, sessionId } = run;
    if (server === undefined || sessionId === undefined || run.isEnded) {
      return undefined;
    }
    const { runId, taskId } = run.assignment;
    let markClosed = (): void => undefined;
    const closed = new Promise<void>((resolve) => {
      markClosed = resolve;
    });
    const terminal: Terminal = {
      taskId,
      sessionId,
      server,
      pty: undefined,
      stream: createTerminalStream(runId, options, settings),
      pending: [],
      runIds: new Set([runId]),
      run,
      idleSince: performance.now(),
      isClosing: false,
      isExited: false,
      closed,
      markClosed,
      timers: {},
    };
    const replaced = terminals.get(taskId);
    if (replaced !== undefined) {
      closeTerminal(replaced, 'another terminal opened');
    }
    terminals.set(taskId, terminal);
    void loadPty()
      .then((pty) => {
        if (terminal.isClosing) {
          forget(terminal);
          return;
        }
        const tui = pty.spawn(command, ['--server', server.url, '--session', sessionId], {
          name: 'xterm-256color',
          cols,
          rows,
          cwd: join(root, 'tasks', taskId),
          env: { ...server.env, TERM: 'xterm-256color' },
        });
        terminal.pty = tui;
        tui.onData((data) => terminal.stream.write(data));
        tui.onExit(() => forget(terminal));
        for (const keys of terminal.pending.splice(0)) {
          tui.write(keys.toString('utf8'));
        }
      })
      .catch((error) => {
        console.warn(`[ai-router-worker] run ${runId}: could not open opencode's terminal: ${errorMessage(error)}`);
        forget(terminal);
      });
    return terminal;
  };

  /** The terminal that serves, or served, a run; a running run's is opened when it has none. */
  const terminalFor = (runId: string, cols: number, rows: number): Terminal | undefined => {
    const held = terminalOfRun(runId);
    if (held !== undefined) {
      return held.isClosing || held.isExited ? undefined : held;
    }
    const run = runs.get(runId);
    return run === undefined ? undefined : openTerminal(run, cols, rows);
  };

  return {
    start: (assignment, report) => {
      const run: DrivenRun = {
        assignment,
        report,
        server: undefined,
        sessionId: undefined,
        prompts: new Set(),
        steering: new Map(),
        pendingInput: [],
        before: undefined,
        names: new Map(),
        usage: undefined,
        isStopped: false,
        isFinishing: false,
        isEnded: false,
        unlisten: [],
        stopTimer: undefined,
      };
      runs.set(assignment.runId, run);
      void begin(run).catch((error) => end(run, undefined, `could not start the opencode run: ${errorMessage(error)}`));
      return {
        input: (text) => {
          void steer(run, text).catch((error) =>
            console.warn(
              `[ai-router-worker] run ${assignment.runId}: could not steer opencode: ${errorMessage(error)}`,
            ),
          );
        },
        stop: () => {
          if (run.isStopped || run.isFinishing || run.isEnded) {
            return;
          }
          run.isStopped = true;
          void interrupt(run).catch((error) =>
            end(run, undefined, `could not interrupt opencode: ${errorMessage(error)}`),
          );
        },
      };
    },
    keys: (runId, data) => {
      const terminal = terminalFor(runId, settings.cols, settings.rows);
      if (terminal === undefined) {
        return false;
      }
      if (terminal.pty === undefined) {
        terminal.pending.push(data);
      } else {
        terminal.pty.write(data.toString('utf8'));
      }
      // Someone is typing into a kept terminal: it isn't idle.
      if (terminal.run === undefined) {
        waitIdle(terminal);
      }
      return true;
    },
    resize: (runId, cols, rows) => {
      const terminal = terminalFor(runId, cols, rows);
      if (terminal === undefined) {
        return false;
      }
      terminal.pty?.resize(cols, rows);
      return true;
    },
    release: (runId) => {
      const terminal = terminalOfRun(runId);
      if (terminal === undefined || terminal.isClosing || terminal.isExited || terminal.run !== undefined) {
        return false;
      }
      closeTerminal(terminal, 'released');
      return true;
    },
    stop: async () => {
      for (const run of [...runs.values()]) {
        run.isStopped = true;
      }
      const held = [...terminals.values()];
      for (const terminal of held) {
        closeTerminal(terminal, '');
      }
      await Promise.all([supervisor.stop(), ...held.map((terminal) => terminal.closed)]);
    },
  };
}
