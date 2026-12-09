/**
 * The `claude` harness: Claude Code in its terminal UI, in a pseudo-terminal the worker holds.
 *
 * @remarks
 * Each task has a folder of its own under the worker's root, `tasks/<taskId>`, reused by every run of the task, so
 * Claude Code finds its session there again. The worker starts `claude` in a pty with:
 *
 * - `--session-id` (a new session) or `--resume` (the session the task's last run returned);
 * - the workspace's tools as its only MCP server (`--mcp-config`, `--strict-mcp-config`), all of them allowed;
 * - the task's system prompt after Claude Code's own (`--append-system-prompt`);
 * - `--settings` with command hooks that post each hook's input to a server the worker opens for the session, on
 *   127.0.0.1 at a random path (see `claude-hook.ts`).
 *
 * SessionStart, then a quiet terminal, says Claude Code is ready, and the task's newest message is pasted in. Tool
 * hooks and a poll read the transcript for the run's events. Stop ends the run `idle` with the session id; a
 * permission prompt or a question ends it `needs_you`. Either way Claude Code is kept open, so a person can attach,
 * and the task's next run takes that terminal over and pastes its message in. A kept Claude Code is stopped when the
 * app releases it (its task was closed), when it has waited `idleCloseMs`, when more than `maxKeptSessions` wait (the
 * one that waited longest goes), and when the worker stops. Each one that exits is told to the app, so Attach goes.
 *
 * node-pty is a native module: it is loaded only when a `claude` run starts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { errorMessage, RunEventKind } from '@cubicecho/agent-core';
import type { IPty } from 'node-pty';
import { z } from 'zod';
import { type Assignment, type ChatMessage, type RunFinish, RunOutcome } from '../../protocol/worker.ts';
import type { ClaudeHarnessSettings } from '../defaults.ts';
import type { Delivery } from '../doors.ts';
import { createTranscriptReader, type TranscriptReader, WORKSPACE_SERVER } from './claude-transcript.ts';
import type { HarnessReport, HarnessRun } from './harness.ts';

/** The script every hook runs. */
export const CLAUDE_HOOK_SCRIPT = fileURLToPath(new URL('./claude-hook.ts', import.meta.url));

/** The hook events the worker listens to. */
const HookEvent = {
  SessionStart: 'SessionStart',
  UserPromptSubmit: 'UserPromptSubmit',
  PreToolUse: 'PreToolUse',
  PostToolUse: 'PostToolUse',
  Notification: 'Notification',
  Stop: 'Stop',
} as const;

/** The notifications that mean Claude Code is waiting on a person. */
const NEEDS_YOU_NOTIFICATIONS: ReadonlySet<string> = new Set([
  'permission_prompt',
  'elicitation_dialog',
  'elicitation_url_dialog',
  'agent_needs_input',
]);

/** Claude Code's tool that asks the person questions in the terminal. */
const ASK_TOOL = 'AskUserQuestion';
/** What a pasted text is wrapped in, so newlines in it don't submit it early. */
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const ENTER = '\r';
/** What Claude Code's dialog asking whether to trust a new folder says. */
const TRUST_DIALOG = /trust (the files in )?this folder|do you trust/i;
/** How much recent output is kept to look for the trust dialog in. */
const RECENT_OUTPUT_CHARS = 4_096;
/** A task id that is safe as a folder name. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
/** The environment variable the hook script reads the worker's address from. */
const HOOK_URL_VARIABLE = 'AI_ROUTER_HOOK_URL';
/** How many random bytes name the hook server's path, so nothing else on the machine can guess it. */
const HOOK_PATH_BYTES = 16;
/** The answer to a hook's post. */
const NO_CONTENT = 204;

/** What a hook posts: the fields the worker reads, the rest kept as sent. */
const hookInputSchema = z.looseObject({
  hook_event_name: z.string(),
  session_id: z.string().optional(),
  transcript_path: z.string().optional(),
  tool_name: z.string().optional(),
  tool_input: z.unknown().optional(),
  notification_type: z.string().optional(),
  message: z.string().optional(),
  last_assistant_message: z.string().optional(),
});
type HookInput = z.infer<typeof hookInputSchema>;

/** What the harness is built with. */
export interface ClaudeHarnessOptions {
  /** The `claude` executable. */
  command: string;
  /** The worker's root: task folders go under `tasks/`. */
  root: string;
  /** Claude Code's `--permission-mode`. */
  permissionMode: string;
  /** Posts a run's terminal output to the app. */
  postTerminal: (runId: string, bytes: Uint8Array) => Promise<Delivery>;
  /** Tells the app a run's terminal closed. */
  postTerminalClosed: (runId: string) => Promise<Delivery>;
  /** How long Claude Code gets after SIGTERM before it is killed. */
  killGraceMs: number;
  settings: ClaudeHarnessSettings;
}

/** The `claude` harness: every Claude Code the worker holds, by task. */
export interface ClaudeHarness {
  /**
   * Starts a run: in the task's Claude Code if one is still open, otherwise in a new one.
   *
   * @param assignment - The run.
   * @param report - Hears its events and its end.
   * @returns The run.
   */
  start(assignment: Assignment, report: HarnessReport): HarnessRun;
  /**
   * Types raw keys from an attached person into the terminal that serves, or served, a run.
   *
   * @param runId - The run.
   * @param data - The keys.
   * @returns False when no terminal here serves the run.
   */
  keys(runId: string, data: Buffer): boolean;
  /**
   * Resizes the terminal that serves, or served, a run.
   *
   * @param runId - The run.
   * @param cols - Columns.
   * @param rows - Rows.
   * @returns False when no terminal here serves the run.
   */
  resize(runId: string, cols: number, rows: number): boolean;
  /**
   * Stops the Claude Code a finished run left open, unless a later run of its task is in it now.
   *
   * @param runId - The finished run.
   * @returns False when there is none to stop.
   */
  release(runId: string): boolean;
  /**
   * Stops every Claude Code the worker holds, the ones kept open after their run included.
   *
   * @returns Resolves once each has exited and the app was told its terminal closed.
   */
  stop(): Promise<void>;
}

/** A run the harness is driving. */
interface DrivenRun {
  assignment: Assignment;
  report: HarnessReport;
  /** Texts to paste once the terminal is ready, in order. */
  pending: string[];
  /** Whether Claude Code took this run's first prompt (UserPromptSubmit). */
  isSubmitted: boolean;
  /** Whether the host asked to stop it. */
  isStopped: boolean;
  /** The session it runs in, once one is open. */
  session: Session | undefined;
}

/** One Claude Code in its terminal, serving one task. */
interface Session {
  taskId: string;
  /** Claude's session id, as the hooks last named it. */
  sessionId: string;
  pty: IPty;
  hooks: Server;
  transcript: TranscriptReader;
  transcriptPath: string | undefined;
  terminal: TerminalStream;
  /** Every run it served, so an attached person's keys still reach it after the run ended. */
  runIds: Set<string>;
  /** The run it drives now; none while it is kept open for the task's next run. */
  run: DrivenRun | undefined;
  /** When it was last left with no run in it, or last typed into then, by `performance.now()`. */
  idleSince: number;
  /** Resolves once it has exited and the app was told its terminal closed. */
  closed: Promise<void>;
  /** Whether SessionStart came, or the wait for it ran out. */
  isStarted: boolean;
  /** Whether the terminal is ready for a paste. */
  isReady: boolean;
  isExited: boolean;
  /** Whether the trust dialog was answered. */
  isTrusted: boolean;
  recentOutput: string;
  /** Pastes in progress, one after another. */
  typing: Promise<void>;
  timers: {
    sessionStart?: NodeJS.Timeout;
    quiet?: NodeJS.Timeout;
    submit?: NodeJS.Timeout;
    poll?: NodeJS.Timeout;
    idleClose?: NodeJS.Timeout;
    kill?: NodeJS.Timeout;
  };
}

/** A run's terminal output on its way to the app, in batches. */
interface TerminalStream {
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

/** node-pty, loaded once, the first time a `claude` run starts. */
let ptyModule: Promise<typeof import('node-pty')> | undefined;

/**
 * Loads node-pty.
 *
 * @returns The module.
 */
function loadPty(): Promise<typeof import('node-pty')> {
  ptyModule ??= import('node-pty');
  return ptyModule;
}

/**
 * Quotes a word for the shell Claude Code runs hook commands in.
 *
 * @param word - The word.
 * @returns It in single quotes.
 */
function shellQuote(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`;
}

/**
 * Reads a chat message's content as text.
 *
 * @param message - The message.
 * @returns Its text parts, joined.
 */
function contentText(message: ChatMessage): string {
  const { content } = message;
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part: unknown) => (typeof part === 'object' && part !== null && 'text' in part ? String(part.text) : ''))
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * What to paste into Claude Code for an assignment.
 *
 * @param assignment - The run.
 * @returns The newest user message; a whole conversation that has no session yet is replayed, labelled.
 */
export function promptOf(assignment: Assignment): string {
  const { messages, harnessSession } = assignment;
  const spoken = messages.filter((message) => message.role === 'user' || message.role === 'assistant');
  const isReplay = harnessSession === null && spoken.length > 1;
  if (!isReplay) {
    const newest = messages.findLast((message) => message.role === 'user');
    return newest === undefined ? '' : contentText(newest);
  }
  const lines = spoken
    .map((message) => ({ speaker: message.role === 'user' ? 'User' : 'You', text: contentText(message) }))
    .filter(({ text }) => text !== '')
    .map(({ speaker, text }) => `${speaker}: ${text}`);
  return `The conversation so far:\n\n${lines.join('\n\n')}`;
}

/**
 * The arguments `claude` is started with.
 *
 * @param assignment - The run.
 * @param sessionArgs - `--session-id <id>` or `--resume <id>`.
 * @param options - The permission mode and the hook timeout.
 * @returns The arguments.
 */
export function claudeArgs(
  assignment: Assignment,
  sessionArgs: string[],
  options: { permissionMode: string; hookTimeoutSeconds: number },
): string[] {
  const hook = {
    type: 'command',
    command: `${shellQuote(process.execPath)} ${shellQuote(CLAUDE_HOOK_SCRIPT)}`,
    timeout: options.hookTimeoutSeconds,
  };
  const hooks = Object.fromEntries(Object.values(HookEvent).map((event) => [event, [{ hooks: [hook] }]]));
  const mcpConfig = { mcpServers: { [WORKSPACE_SERVER]: { type: 'http', url: assignment.mcpUrl } } };
  const systemPrompt = assignment.systemPrompt ?? '';
  return [
    ...sessionArgs,
    '--model',
    assignment.model,
    '--mcp-config',
    JSON.stringify(mcpConfig),
    '--strict-mcp-config',
    '--permission-mode',
    options.permissionMode,
    '--allowedTools',
    `mcp__${WORKSPACE_SERVER}`,
    '--settings',
    JSON.stringify({ hooks }),
    ...(systemPrompt === '' ? [] : ['--append-system-prompt', systemPrompt]),
  ];
}

/**
 * Says what an AskUserQuestion call asks.
 *
 * @param input - The call's input.
 * @returns Its questions, one per line, or the input as JSON when it has none.
 */
function questionsOf(input: unknown): string {
  const questions: unknown = typeof input === 'object' && input !== null ? Reflect.get(input, 'questions') : undefined;
  if (!Array.isArray(questions)) {
    return JSON.stringify(input ?? {});
  }
  return questions
    .map((question: unknown) => {
      const text: unknown = typeof question === 'object' && question !== null ? Reflect.get(question, 'question') : '';
      return typeof text === 'string' ? text : '';
    })
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * Makes a run's terminal output stream.
 *
 * @param runId - The run the first output belongs to.
 * @param doors - Post a chunk, and say the terminal closed.
 * @param settings - The batch's wait and size.
 * @returns The stream.
 */
function createTerminalStream(
  runId: string,
  doors: Pick<ClaudeHarnessOptions, 'postTerminal' | 'postTerminalClosed'>,
  settings: Pick<ClaudeHarnessSettings, 'terminalFlushMs' | 'terminalChunkBytes'>,
): TerminalStream {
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

/**
 * Builds the `claude` harness.
 *
 * @param options - The executable, the root, the permission mode, the terminal door and the settings.
 * @returns The harness.
 */
export function createClaudeHarness(options: ClaudeHarnessOptions): ClaudeHarness {
  const { command, root, permissionMode, killGraceMs, settings } = options;
  const sessions = new Map<string, Session>();

  const sessionOfRun = (runId: string): Session | undefined =>
    [...sessions.values()].find((session) => session.runIds.has(runId));

  const kill = (session: Session): void => {
    if (session.isExited || session.timers.kill !== undefined) {
      return;
    }
    session.pty.kill('SIGTERM');
    session.timers.kill = setTimeout(() => {
      if (!session.isExited) {
        session.pty.kill('SIGKILL');
      }
    }, killGraceMs);
    session.timers.kill.unref();
  };

  const drain = (session: Session): void => {
    const { run, transcriptPath } = session;
    if (run === undefined || transcriptPath === undefined) {
      return;
    }
    for (const event of session.transcript.read(transcriptPath)) {
      run.report.event(event);
    }
  };

  /** Pastes a text into Claude Code and presses Enter, after any paste still going. */
  const paste = (session: Session, text: string): Promise<void> => {
    session.typing = session.typing.then(async () => {
      if (session.isExited) {
        return;
      }
      session.pty.write(`${PASTE_START}${text}${PASTE_END}`);
      await delay(settings.pasteEnterDelayMs);
      if (!session.isExited) {
        session.pty.write(ENTER);
      }
    });
    return session.typing;
  };

  /** Pastes what the run has waiting, and presses Enter again if Claude Code doesn't take the first prompt. */
  const sendPending = (session: Session): void => {
    const { run } = session;
    if (run === undefined || !session.isReady) {
      return;
    }
    for (const text of run.pending.splice(0)) {
      void paste(session, text).then(() => {
        if (run.isSubmitted || session.timers.submit !== undefined) {
          return;
        }
        session.timers.submit = setTimeout(() => {
          if (!run.isSubmitted && session.run === run && !session.isExited) {
            console.warn(`[ai-router-worker] run ${run.assignment.runId}: Claude Code took no prompt; pressing Enter`);
            session.pty.write(ENTER);
          }
        }, settings.submitRetryMs);
      });
    }
  };

  const markReady = (session: Session): void => {
    if (session.isReady) {
      return;
    }
    session.isReady = true;
    sendPending(session);
  };

  const markStarted = (session: Session): void => {
    if (session.isStarted) {
      return;
    }
    session.isStarted = true;
    clearTimeout(session.timers.sessionStart);
    session.timers.quiet = setTimeout(() => markReady(session), settings.readyQuietMs);
  };

  /** Starts, or starts again, the wait after which a session with no run in it is stopped. */
  const waitIdle = (session: Session): void => {
    clearTimeout(session.timers.idleClose);
    session.idleSince = performance.now();
    session.timers.idleClose = setTimeout(() => {
      console.log(
        `[ai-router-worker] task ${session.taskId}: Claude Code waited ${settings.idleCloseMs} ms; stopping it`,
      );
      kill(session);
    }, settings.idleCloseMs);
    session.timers.idleClose.unref();
  };

  /** Keeps a session open for its task's next run; one more than the cap stops the one that has waited longest. */
  const keep = (session: Session): void => {
    waitIdle(session);
    const kept = [...sessions.values()].filter(
      (held) => held.run === undefined && !held.isExited && held.timers.kill === undefined,
    );
    if (kept.length <= settings.maxKeptSessions) {
      return;
    }
    const longest = kept.reduce((oldest, held) => (held.idleSince < oldest.idleSince ? held : oldest));
    console.log(
      `[ai-router-worker] task ${longest.taskId}: more than ${settings.maxKeptSessions} Claude Codes kept; stopping it`,
    );
    kill(longest);
  };

  const unbind = (session: Session): DrivenRun | undefined => {
    const { run } = session;
    session.run = undefined;
    clearTimeout(session.timers.submit);
    clearInterval(session.timers.poll);
    session.timers.submit = undefined;
    session.timers.poll = undefined;
    return run;
  };

  const finish = (session: Session, outcome: RunOutcome, said: string): void => {
    drain(session);
    const run = unbind(session);
    if (run === undefined) {
      return;
    }
    const { messages, usage } = session.transcript.take();
    const hasAnswer = messages.some((message) => message.role === 'assistant' && contentText(message) !== '');
    // A question is always said last; an answer only when the transcript showed none.
    const isSaidAdded = said !== '' && (outcome === RunOutcome.NeedsYou || !hasAnswer);
    const added: ChatMessage[] = isSaidAdded ? [...messages, { role: 'assistant', content: said }] : messages;
    if (usage !== undefined) {
      run.report.event({ kind: RunEventKind.Usage, usage });
    }
    const result: RunFinish = {
      outcome,
      messages: added,
      ...(usage === undefined ? {} : { usage }),
      harnessSession: session.sessionId,
    };
    run.report.end(result, '');
    keep(session);
  };

  const onHook = (session: Session, hook: HookInput): void => {
    if (hook.session_id !== undefined && hook.session_id !== '') {
      session.sessionId = hook.session_id;
    }
    if (hook.transcript_path !== undefined && hook.transcript_path !== '') {
      session.transcriptPath = hook.transcript_path;
    }
    if (hook.hook_event_name === HookEvent.SessionStart) {
      markStarted(session);
      return;
    }
    const { run } = session;
    if (run === undefined) {
      return;
    }
    switch (hook.hook_event_name) {
      case HookEvent.UserPromptSubmit:
        run.isSubmitted = true;
        clearTimeout(session.timers.submit);
        break;
      case HookEvent.PreToolUse:
        drain(session);
        if (hook.tool_name === ASK_TOOL) {
          finish(session, RunOutcome.NeedsYou, questionsOf(hook.tool_input));
        }
        break;
      case HookEvent.PostToolUse:
        drain(session);
        break;
      case HookEvent.Notification:
        if (NEEDS_YOU_NOTIFICATIONS.has(hook.notification_type ?? '')) {
          finish(session, RunOutcome.NeedsYou, hook.message ?? 'Claude Code is waiting for you in its terminal.');
        }
        break;
      case HookEvent.Stop:
        // A turn that ends before this run's prompt was taken is a person's, typed while attached.
        if (run.isSubmitted) {
          finish(session, RunOutcome.Idle, hook.last_assistant_message ?? '');
        }
        break;
      default:
        break;
    }
  };

  const openHooks = async (onInput: (hook: HookInput) => void): Promise<{ server: Server; url: string }> => {
    const path = `/hooks/${randomBytes(HOOK_PATH_BYTES).toString('hex')}`;
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) {
        body += String(chunk);
      }
      response.writeHead(NO_CONTENT).end();
      if (request.method !== 'POST' || request.url !== path) {
        return;
      }
      try {
        const parsed = hookInputSchema.safeParse(JSON.parse(body));
        if (parsed.success) {
          onInput(parsed.data);
        }
      } catch {
        console.warn('[ai-router-worker] a Claude Code hook posted something that is not JSON');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return { server, url: `http://127.0.0.1:${port}${path}` };
  };

  const bind = (session: Session, run: DrivenRun): void => {
    const { runId } = run.assignment;
    run.session = session;
    session.run = run;
    session.runIds.add(runId);
    session.terminal.retarget(runId);
    clearTimeout(session.timers.idleClose);
    session.timers.idleClose = undefined;
    session.timers.poll = setInterval(() => drain(session), settings.transcriptPollMs);
    // The task's message is in the conversation already: the run's messages are what comes after it.
    session.transcript.skipNextPrompt();
    run.pending.unshift(promptOf(run.assignment));
    sendPending(session);
  };

  const open = async (run: DrivenRun): Promise<void> => {
    const { assignment } = run;
    const { taskId, runId } = assignment;
    if (!SAFE_ID.test(taskId)) {
      run.report.end(undefined, `the task id ${JSON.stringify(taskId)} can't name a folder`);
      return;
    }
    const pty = await loadPty();
    const cwd = join(root, 'tasks', taskId);
    mkdirSync(cwd, { recursive: true });
    // Claude Code's own session ids are v4 UUIDs; it takes any UUID, and the worker runs on Node 22.
    const sessionId = assignment.harnessSession ?? randomUUID();
    const sessionArgs = assignment.harnessSession === null ? ['--session-id', sessionId] : ['--resume', sessionId];
    let session: Session | undefined;
    const hooks = await openHooks((hook) => {
      if (session !== undefined) {
        onHook(session, hook);
      }
    });
    if (run.isStopped) {
      hooks.server.close();
      run.report.end(undefined, 'stopped before Claude Code started');
      return;
    }
    const args = claudeArgs(assignment, sessionArgs, {
      permissionMode,
      hookTimeoutSeconds: settings.hookTimeoutSeconds,
    });
    const terminal = pty.spawn(command, args, {
      name: 'xterm-256color',
      cols: settings.cols,
      rows: settings.rows,
      cwd,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        [HOOK_URL_VARIABLE]: hooks.url,
        DISABLE_AUTOUPDATER: '1',
        CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
      },
    });
    let markClosed: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => {
      markClosed = resolve;
    });
    const opened: Session = {
      taskId,
      sessionId,
      pty: terminal,
      hooks: hooks.server,
      transcript: createTranscriptReader(),
      transcriptPath: undefined,
      terminal: createTerminalStream(runId, options, settings),
      runIds: new Set(),
      run: undefined,
      idleSince: performance.now(),
      closed,
      isStarted: false,
      isReady: false,
      isExited: false,
      isTrusted: false,
      recentOutput: '',
      typing: Promise.resolve(),
      timers: {},
    };
    session = opened;
    sessions.set(taskId, opened);
    console.log(`[ai-router-worker] run ${runId}: Claude Code started in ${cwd} (${sessionArgs.join(' ')})`);

    terminal.onData((data) => {
      opened.terminal.write(data);
      if (!opened.isStarted && !opened.isTrusted) {
        opened.recentOutput = (opened.recentOutput + stripVTControlCharacters(data)).slice(-RECENT_OUTPUT_CHARS);
        if (TRUST_DIALOG.test(opened.recentOutput)) {
          // The folder is the worker's own, made for this task: say yes, the dialog's first choice, once it is drawn.
          opened.isTrusted = true;
          setTimeout(() => {
            if (!opened.isExited) {
              terminal.write(ENTER);
            }
          }, settings.readyQuietMs);
        }
      }
      if (opened.isStarted && !opened.isReady) {
        clearTimeout(opened.timers.quiet);
        opened.timers.quiet = setTimeout(() => markReady(opened), settings.readyQuietMs);
      }
    });
    terminal.onExit(({ exitCode, signal }) => {
      opened.isExited = true;
      for (const timer of Object.values(opened.timers)) {
        clearTimeout(timer);
      }
      void opened.terminal
        .close()
        .catch(() => undefined)
        .then(markClosed);
      opened.hooks.close();
      if (sessions.get(taskId) === opened) {
        sessions.delete(taskId);
      }
      drain(opened);
      const ended = unbind(opened);
      const how = signal !== undefined && signal !== 0 ? `signal ${signal}` : `code ${exitCode}`;
      ended?.report.end(undefined, `Claude Code exited with ${how} before the run finished`);
    });
    opened.timers.sessionStart = setTimeout(() => {
      console.warn(`[ai-router-worker] run ${runId}: no SessionStart from Claude Code; pasting once it is quiet`);
      markStarted(opened);
    }, settings.sessionStartTimeoutMs);
    bind(opened, run);
  };

  return {
    start: (assignment, report) => {
      const run: DrivenRun = {
        assignment,
        report,
        pending: [],
        isSubmitted: false,
        isStopped: false,
        session: undefined,
      };
      const held = sessions.get(assignment.taskId);
      if (held !== undefined && held.run !== undefined) {
        report.end(undefined, `task ${assignment.taskId} already has a claude run on this worker`);
      } else if (held !== undefined && !held.isExited) {
        console.log(`[ai-router-worker] run ${assignment.runId}: taking over the task's open Claude Code`);
        bind(held, run);
      } else {
        void open(run).catch((error) => {
          run.report.end(undefined, `could not start Claude Code: ${errorMessage(error)}`);
        });
      }
      return {
        input: (text) => {
          run.pending.push(text);
          if (run.session !== undefined && run.session.run === run) {
            sendPending(run.session);
          }
        },
        stop: () => {
          run.isStopped = true;
          if (run.session !== undefined && run.session.run === run) {
            kill(run.session);
          }
        },
      };
    },
    keys: (runId, data) => {
      const session = sessionOfRun(runId);
      if (session === undefined || session.isExited) {
        return false;
      }
      session.pty.write(data);
      // Someone is typing into a kept Claude Code: it isn't idle.
      if (session.run === undefined && session.timers.kill === undefined) {
        waitIdle(session);
      }
      return true;
    },
    resize: (runId, cols, rows) => {
      const session = sessionOfRun(runId);
      if (session === undefined || session.isExited) {
        return false;
      }
      session.pty.resize(cols, rows);
      return true;
    },
    release: (runId) => {
      const session = sessionOfRun(runId);
      if (session === undefined || session.isExited || session.run !== undefined) {
        return false;
      }
      console.log(`[ai-router-worker] task ${session.taskId}: released; stopping its Claude Code`);
      kill(session);
      return true;
    },
    stop: async () => {
      const held = [...sessions.values()];
      for (const session of held) {
        kill(session);
      }
      await Promise.all(held.map((session) => session.closed));
    },
  };
}
