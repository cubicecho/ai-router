import { randomBytes } from 'node:crypto';
import type { CallToolResult, Tool } from '@cubicecho/mcp-host';
import { MS_PER_MINUTE } from '../consts.ts';
import type { ToolsSettings } from '../defaults.ts';
import { serverOfLinkKey } from './link-overrides.ts';

// Session handles: how a server whose isolation is `handle` gives each client an instance of its own on
// /mcp/w/<workspace>. `<server>__open_session` starts one and answers its handle; every other tool of the server takes
// the handle as `session_handle`, and the call runs on that instance. A handle belongs to the workspace it was opened
// through, and closes after going unused, on `close_session`, when its server's row changes, and at shutdown.

/** The door's tool that opens a session handle on a server isolated by handle. */
export const OPEN_SESSION_TOOL = 'open_session';
/** The door's tool that closes one. */
export const CLOSE_SESSION_TOOL = 'close_session';
/** The argument every other tool of such a server takes, naming the handle the call runs in. */
export const SESSION_HANDLE_ARG = 'session_handle';

/** What every handle starts with, so a model and a log can tell one from other ids. */
const HANDLE_PREFIX = 'ses_';
/** Random bytes in a handle: it is a bearer for an instance, so it is a secret, never a guessable id. */
const HANDLE_BYTES = 24;
/** What separates the server's id from the handle in the pool key of the handle's instance. */
const HANDLE_KEY_SEPARATOR = ':h:';

/** A handle refused, or one that can't be opened, with what the model should do about it. */
export class HandleError extends Error {
  /**
   * @param message - What the model is told.
   */
  constructor(message: string) {
    super(message);
    this.name = 'HandleError';
  }
}

/** One open handle, as the ledger lists it. */
export interface OpenHandle {
  /** The handle the client holds. */
  handle: string;
  /** The instance it is opened on: the server's id, or the pool key of a link's own instance (`link-overrides.ts`). */
  serverId: string;
  /** The pool key its own instance runs under. */
  key: string;
}

/** The handle settings the ledger reads. */
type HandleSettings = Pick<ToolsSettings, 'handleIdleMs' | 'maxHandlesPerServer'>;

/** The session handles open on the door: whose each is, which server it reaches, and when it expires. */
export interface HandleLedger {
  /**
   * Opens a handle.
   *
   * @throws {@link HandleError} when the server already has as many handles as it may.
   */
  open(workspaceId: string, serverId: string, fingerprint: string): OpenHandle;
  /**
   * Finds the instance a handle reaches, and restarts its idle clock.
   *
   * @throws {@link HandleError} for a handle that is unknown, expired, closed, another server's or another
   * workspace's: one answer for each, so a caller can't tell whether a handle it doesn't own exists.
   */
  resolve(workspaceId: string, serverId: string, handle: string): OpenHandle;
  /**
   * Closes a handle.
   *
   * @throws {@link HandleError} as {@link HandleLedger.resolve} does.
   */
  close(workspaceId: string, serverId: string, handle: string): void;
  /**
   * Forgets every handle on a server, its links' own instances' too, as a restart does.
   *
   * @returns How many were forgotten.
   */
  closeServer(serverId: string): number;
  /** How many handles are open on a server, on its links' own instances too. */
  countOn(serverId: string): number;
  /** Forgets a handle whose instance could not start. A handle already gone is no error. */
  discard(handle: string): void;
  /**
   * Forgets every handle whose server is no longer as it was opened on: deleted, changed or no longer isolated.
   *
   * @returns How many were forgotten.
   */
  keepCurrent(fingerprintOf: (serverId: string) => string | undefined): number;
  /** Every open handle. */
  list(): OpenHandle[];
  /** Forgets every handle, at shutdown, so no timer is left behind. */
  clear(): void;
}

/** A handle as the ledger keeps it. */
interface Entry extends OpenHandle {
  workspaceId: string;
  /** The server's row as the handle's instance was dialled from it. */
  fingerprint: string;
  /** Fires after the idle time; restarted on every use. */
  timer: NodeJS.Timeout;
}

/**
 * Builds the pool key a handle's instance runs under, or a try's own instance (`server-trials.ts`).
 *
 * @param serverId - The server.
 * @param handle - The handle, or the try's name.
 * @returns `<serverId>:h:<handle>`, which is never a server's id.
 */
export function handleKey(serverId: string, handle: string): string {
  return `${serverId}${HANDLE_KEY_SEPARATOR}${handle}`;
}

/**
 * Finds the server a pool key belongs to.
 *
 * @param key - A pool key: a server's id, a link's own instance's, or a handle's instance's on either.
 * @returns The server's id: the key itself, or the part before the workspace and the handle.
 */
export function serverOfKey(key: string): string {
  const [instance = key] = key.split(HANDLE_KEY_SEPARATOR);
  return serverOfLinkKey(instance);
}

/**
 * Builds an empty ledger.
 *
 * @param settings - How long a handle lives unused, and how many a server may have.
 * @param onExpire - Told once a handle that went unused is forgotten, so its instance can be closed.
 * @returns The ledger.
 */
export function createHandleLedger(settings: HandleSettings, onExpire: () => void): HandleLedger {
  const entries = new Map<string, Entry>();

  /**
   * Starts a handle's idle clock.
   *
   * @param handle - The handle.
   * @returns The timer, which doesn't keep the process alive.
   */
  const startTimer = (handle: string): NodeJS.Timeout => {
    const timer = setTimeout(() => {
      if (entries.delete(handle)) {
        onExpire();
      }
    }, settings.handleIdleMs);
    timer.unref();
    return timer;
  };

  /**
   * Finds a handle the caller may use.
   *
   * @param workspaceId - The workspace the call came through.
   * @param serverId - The server the call is for.
   * @param handle - The handle sent.
   * @returns Its entry.
   * @throws {@link HandleError} with one answer for every way it can fail.
   */
  const owned = (workspaceId: string, serverId: string, handle: string): Entry => {
    const entry = entries.get(handle);
    const isUsable = entry !== undefined && entry.workspaceId === workspaceId && entry.serverId === serverId;
    if (!isUsable) {
      throw new HandleError(
        `Unknown or expired ${SESSION_HANDLE_ARG} "${handle}". Call ${OPEN_SESSION_TOOL} for a new one, and pass it ` +
          'on every call.',
      );
    }
    return entry;
  };

  // A handle on a link's own instance counts as its server's.
  const isOnServer = (entry: Entry, serverId: string): boolean => serverOfKey(entry.serverId) === serverOfKey(serverId);
  const countOn = (serverId: string): number =>
    [...entries.values()].filter((entry) => isOnServer(entry, serverId)).length;

  const listed = ({ handle, serverId, key }: Entry): OpenHandle => ({ handle, serverId, key });

  /**
   * Forgets the handles a predicate picks.
   *
   * @param isDropped - Says whether a handle goes.
   * @returns How many went.
   */
  const forgetWhere = (isDropped: (entry: Entry) => boolean): number => {
    let forgotten = 0;
    for (const [handle, entry] of entries) {
      if (isDropped(entry)) {
        clearTimeout(entry.timer);
        entries.delete(handle);
        forgotten += 1;
      }
    }
    return forgotten;
  };

  return {
    open: (workspaceId, serverId, fingerprint) => {
      const onServer = countOn(serverId);
      if (onServer >= settings.maxHandlesPerServer) {
        throw new HandleError(
          `Too many sessions are open on this server (${settings.maxHandlesPerServer}). Close one with ` +
            `${CLOSE_SESSION_TOOL} first.`,
        );
      }
      const handle = `${HANDLE_PREFIX}${randomBytes(HANDLE_BYTES).toString('base64url')}`;
      const entry: Entry = {
        handle,
        serverId,
        key: handleKey(serverId, handle),
        workspaceId,
        fingerprint,
        timer: startTimer(handle),
      };
      entries.set(handle, entry);
      return listed(entry);
    },

    resolve: (workspaceId, serverId, handle) => {
      const entry = owned(workspaceId, serverId, handle);
      clearTimeout(entry.timer);
      entry.timer = startTimer(handle);
      return listed(entry);
    },

    close: (workspaceId, serverId, handle) => {
      const entry = owned(workspaceId, serverId, handle);
      clearTimeout(entry.timer);
      entries.delete(handle);
    },

    discard: (handle) => {
      clearTimeout(entries.get(handle)?.timer);
      entries.delete(handle);
    },

    closeServer: (serverId) => forgetWhere((entry) => isOnServer(entry, serverId)),

    countOn: (serverId) => countOn(serverId),

    keepCurrent: (fingerprintOf) => forgetWhere((entry) => fingerprintOf(entry.serverId) !== entry.fingerprint),

    list: () => [...entries.values()].map(listed),

    clear: () => {
      for (const entry of entries.values()) {
        clearTimeout(entry.timer);
      }
      entries.clear();
    },
  };
}

/** The handle argument as it is added to every tool of a server isolated by handle. */
const HANDLE_PROPERTY = {
  type: 'string',
  description:
    `The ${SESSION_HANDLE_ARG} ${OPEN_SESSION_TOOL} returned. Calls with the same handle share state; calls with ` +
    'different handles never do.',
} as const;

/**
 * Lists a server's tools as the door offers them when the server is isolated by handle.
 *
 * @param namespaced - Puts the server's name in front of one of its tool names.
 * @param tools - The server's own tools, already namespaced.
 * @param handleIdleMs - How long a handle lives unused, told in `open_session`'s description.
 * @returns `open_session` and `close_session`, then every tool with a required `session_handle` argument added.
 */
export function withSessionTools(namespaced: (name: string) => string, tools: Tool[], handleIdleMs: number): Tool[] {
  const idleMinutes = Math.round(handleIdleMs / MS_PER_MINUTE);
  const sessionTools: Tool[] = [
    {
      name: namespaced(OPEN_SESSION_TOOL),
      description:
        `Opens a session of your own on this server and returns its ${SESSION_HANDLE_ARG}. Every other tool here ` +
        'needs one: pass it on each call, and calls with the same handle share state (an open browser, a login). ' +
        `Open one per agent or task. A session closes after ${idleMinutes} minutes without a call, or with ` +
        `${CLOSE_SESSION_TOOL}.`,
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: namespaced(CLOSE_SESSION_TOOL),
      description: `Closes a session ${OPEN_SESSION_TOOL} opened, and everything it held. Close a session once done.`,
      inputSchema: {
        type: 'object',
        properties: { [SESSION_HANDLE_ARG]: HANDLE_PROPERTY },
        required: [SESSION_HANDLE_ARG],
      },
    },
  ];
  const decorated = tools.map((tool) => ({
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: { ...tool.inputSchema.properties, [SESSION_HANDLE_ARG]: HANDLE_PROPERTY },
      required: [...(tool.inputSchema.required ?? []), SESSION_HANDLE_ARG],
    },
  }));
  return [...sessionTools, ...decorated];
}

/**
 * Tells whether one of a server's own tools takes a name or argument the door's session tools use, so it can't be
 * offered beside them.
 *
 * @param ownName - The tool's name as the server gave it.
 * @param inputSchema - Its input schema.
 * @returns True for `open_session`, `close_session`, or a tool that already takes `session_handle`.
 */
export function clashesWithSessions(ownName: string, inputSchema: Record<string, unknown>): boolean {
  const { properties } = inputSchema;
  const takesHandle = typeof properties === 'object' && properties !== null && SESSION_HANDLE_ARG in properties;
  return ownName === OPEN_SESSION_TOOL || ownName === CLOSE_SESSION_TOOL || takesHandle;
}

/**
 * What the door adds to an isolated server's instructions.
 *
 * @param handleIdleMs - How long a handle lives unused.
 * @returns The paragraph, its tool names unprefixed as the section reads them.
 */
export function sessionInstructions(handleIdleMs: number): string {
  const idleMinutes = Math.round(handleIdleMs / MS_PER_MINUTE);
  return (
    `This server keeps state per session. Call ${OPEN_SESSION_TOOL} first and pass the ${SESSION_HANDLE_ARG} it ` +
    `returns on every other call; calls with different handles never share state. Call ${CLOSE_SESSION_TOOL} once ` +
    `done; a session also closes after ${idleMinutes} minutes without a call.`
  );
}

/**
 * Answers a session tool with text.
 *
 * @param text - What to say.
 * @param isError - Whether it is a tool error.
 * @returns The result.
 */
export function sessionResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) };
}

/**
 * Takes a call's handle out of its arguments.
 *
 * @param args - The call's arguments.
 * @returns The handle, or undefined when there is none or it isn't a string, and the arguments without it.
 */
export function takeHandle(args: unknown): { handle: string | undefined; rest: Record<string, unknown> } {
  const isObject = typeof args === 'object' && args !== null;
  if (!isObject) {
    return { handle: undefined, rest: {} };
  }
  const { [SESSION_HANDLE_ARG]: value, ...rest } = Object.fromEntries(Object.entries(args));
  return { handle: typeof value === 'string' ? value : undefined, rest };
}
