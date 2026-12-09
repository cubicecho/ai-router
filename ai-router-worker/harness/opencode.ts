/**
 * The `opencode` harness: opencode's agent, driven over the HTTP API of the `opencode serve` the worker runs.
 *
 * @remarks
 * Each task has a folder of its own under the worker's root, `tasks/<taskId>`, which is its session's location. The
 * worker writes an `opencode.jsonc` there with the router's `/v1` as the provider and the workspace's MCP door as the
 * only MCP server; the server's own config denies every built-in tool (`opencode-server.ts`). A run:
 *
 * - resumes the task's session, or makes one in the folder;
 * - sets the task's system prompt as the session's `ai-router.system` instruction entry;
 * - answers a question the last run ended on with the newest message, or prompts it (the whole conversation, when the
 *   session is new);
 * - follows the session's events into run events, and ends on `session.execution.succeeded` (`idle`), a form or a
 *   permission request (`needs_you`), or a failure.
 *
 * Steering is a prompt delivered as `steer`; a stop interrupts the session and empties its inbox. Someone who attaches
 * gets `opencode --server <url> --session <id>` in a pty, opened at their first resize or keys and closed with the run.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, RunEventKind } from '@cubicecho/agent-core';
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
} from './opencode-server.ts';
import { promptOf } from './prompt.ts';
import { createTerminalStream, loadPty, type TerminalDoors, type TerminalStream } from './terminal.ts';

/** A task id that is safe as a folder name. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
/** The instruction entry the task's system prompt is set as. */
const SYSTEM_ENTRY = 'ai-router.system';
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
   * Types an attached person's keys into a run's terminal, opening it first.
   *
   * @param runId - The run.
   * @param data - The keys.
   * @returns False when no run here has that id.
   */
  keys(runId: string, data: Buffer): boolean;
  /**
   * Resizes a run's terminal, opening it first.
   *
   * @param runId - The run.
   * @param cols - Columns.
   * @param rows - Rows.
   * @returns False when no run here has that id.
   */
  resize(runId: string, cols: number, rows: number): boolean;
  /**
   * Stops the server, and with it every run on it.
   *
   * @returns Resolves once it has exited.
   */
  stop(): Promise<void>;
}

/** A run's attached terminal: the TUI, as a second client of the run's session. */
interface Attached {
  pty: IPty | undefined;
  stream: TerminalStream;
  /** Keys typed before the TUI started. */
  pending: Buffer[];
  isExited: boolean;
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
  terminal: Attached | undefined;
  stopTimer: NodeJS.Timeout | undefined;
}

/**
 * Writes a task's config when it changed.
 *
 * @param folder - The task's folder.
 * @param assignment - The run.
 * @returns Whether a file was there before and is now different, so the server must reload it.
 */
function writeTaskConfig(folder: string, assignment: Assignment): boolean {
  const path = join(folder, 'opencode.jsonc');
  const wanted = `${JSON.stringify(taskConfig(assignment), null, 2)}\n`;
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
  const { command, root, killGraceMs, settings } = options;
  const supervisor = createOpenCodeSupervisor({ command, root, readyTimeoutMs: settings.readyTimeoutMs, killGraceMs });
  const runs = new Map<string, DrivenRun>();

  const closeTerminal = (run: DrivenRun): void => {
    const attached = run.terminal;
    if (attached === undefined) {
      return;
    }
    if (attached.pty !== undefined && !attached.isExited) {
      attached.pty.kill('SIGTERM');
    } else if (attached.pty === undefined) {
      void attached.stream.close();
    }
  };

  /** Ends a run once: stops listening, closes its terminal, and tells the host. */
  const end = (run: DrivenRun, finish: RunFinish | undefined, why: string): void => {
    if (run.isEnded) {
      return;
    }
    run.isEnded = true;
    clearTimeout(run.stopTimer);
    for (const unlisten of run.unlisten.splice(0)) {
      unlisten();
    }
    closeTerminal(run);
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

  /** Resumes the task's session, or makes one in its folder. */
  const openSession = async (server: OpenCodeServer, assignment: Assignment, folder: string): Promise<string> => {
    const model = { providerID: PROVIDER_ID, id: assignment.model };
    if (assignment.harnessSession !== null) {
      try {
        await server.request('GET', `/api/session/${assignment.harnessSession}`);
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
    const created = await server.request('POST', '/api/session', { location: { directory: folder }, model });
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
    const folder = join(root, 'tasks', assignment.taskId);
    mkdirSync(folder, { recursive: true });
    if (writeTaskConfig(folder, assignment)) {
      await server.request('POST', `/api/location/reload?${locationQuery(folder)}`);
    }
    const sessionId = await openSession(server, assignment, folder);
    run.unlisten.push(server.listen(sessionId, (event) => onEvent(run, event)));
    const newest = listOf(await server.request('GET', `/api/session/${sessionId}/message?order=desc&limit=1`), 'data');
    run.before = newest.length === 0 ? undefined : stringOf(newest[0], 'id');
    if (assignment.systemPrompt !== null && assignment.systemPrompt !== '') {
      await server.request('PUT', `/api/experimental/session/${sessionId}/instructions/entries/${SYSTEM_ENTRY}`, {
        value: assignment.systemPrompt,
      });
    }
    run.server = server;
    run.sessionId = sessionId;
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

  /** Opens a run's attached terminal: the TUI on its session. */
  const attach = (run: DrivenRun, cols: number, rows: number): Attached | undefined => {
    if (run.terminal !== undefined) {
      return run.terminal;
    }
    const { server, sessionId } = run;
    if (server === undefined || sessionId === undefined || run.isEnded) {
      return undefined;
    }
    const { runId, taskId } = run.assignment;
    const attached: Attached = {
      pty: undefined,
      stream: createTerminalStream(runId, options, settings),
      pending: [],
      isExited: false,
    };
    run.terminal = attached;
    void loadPty()
      .then((pty) => {
        if (run.isEnded) {
          void attached.stream.close();
          return;
        }
        const terminal = pty.spawn(command, ['--server', server.url, '--session', sessionId], {
          name: 'xterm-256color',
          cols,
          rows,
          cwd: join(root, 'tasks', taskId),
          env: { ...server.env, TERM: 'xterm-256color' },
        });
        attached.pty = terminal;
        terminal.onData((data) => attached.stream.write(data));
        terminal.onExit(() => {
          attached.isExited = true;
          void attached.stream.close();
          if (run.terminal === attached) {
            run.terminal = undefined;
          }
        });
        for (const keys of attached.pending.splice(0)) {
          terminal.write(keys.toString('utf8'));
        }
      })
      .catch((error) => {
        console.warn(`[ai-router-worker] run ${runId}: could not open opencode's terminal: ${errorMessage(error)}`);
        void attached.stream.close();
      });
    return attached;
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
        terminal: undefined,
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
      const run = runs.get(runId);
      const attached = run === undefined ? undefined : attach(run, settings.cols, settings.rows);
      if (attached === undefined) {
        return false;
      }
      if (attached.pty === undefined) {
        attached.pending.push(data);
      } else if (!attached.isExited) {
        attached.pty.write(data.toString('utf8'));
      }
      return true;
    },
    resize: (runId, cols, rows) => {
      const run = runs.get(runId);
      const attached = run === undefined ? undefined : attach(run, cols, rows);
      if (attached === undefined) {
        return false;
      }
      if (attached.pty !== undefined && !attached.isExited) {
        attached.pty.resize(cols, rows);
      }
      return true;
    },
    stop: async () => {
      for (const run of [...runs.values()]) {
        run.isStopped = true;
        closeTerminal(run);
      }
      await supervisor.stop();
    },
  };
}
