/**
 * The `opencode serve` a worker runs for its `opencode` runs: started at the first run, started again after it dies,
 * stopped with the worker. It listens on 127.0.0.1 behind a password made for each start, and keeps its config,
 * sessions and caches in `<root>/.opencode`, away from the person's own opencode.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { errorMessage } from '@cubicecho/agent-core';

/** The user opencode's Basic auth takes. */
const AUTH_USER = 'opencode';
/** The environment variable both the server and an attached TUI read the password from. */
const PASSWORD_VARIABLE = 'OPENCODE_PASSWORD';
/** How many random bytes make the password. */
const PASSWORD_BYTES = 24;
/** What the server prints once it listens. */
const LISTENING = /server listening on (https?:\/\/\S+)/;
/** The folder under the worker's root that holds the server's own config, data, state, cache and home. */
export const OPENCODE_HOME = '.opencode';
/** The id the router's `/v1` has as an opencode provider. `ai-router` is taken by opencode's own catalogue. */
export const PROVIDER_ID = 'cubic-router';
/** The agent a run's session is on, defined in the task's config with the run's system prompt as its `system`. */
export const RUN_AGENT = 'cubic-router';
/** The folder of the server plugin that makes the run agent's `system` the whole system prompt. */
export const SYSTEM_PLUGIN = fileURLToPath(new URL('./opencode-plugin', import.meta.url));
/** The name the workspace's MCP server has in opencode; its tools are `<name>_<tool>`. */
export const WORKSPACE_SERVER = 'workspace';
/** The event a stream opens with. */
const CONNECTED = 'server.connected';
/** The status a request with nothing to say answers. */
const NO_CONTENT = 204;

/** The server's own config with no local servers. */
const GLOBAL_SETTINGS = {
  update: 'disable',
  share: 'disabled',
  snapshots: false,
  policies: [
    { action: 'provider.use', resource: '*', effect: 'deny' },
    { action: 'provider.use', resource: PROVIDER_ID, effect: 'allow' },
  ],
  agents: { title: { disabled: true }, build: { disabled: true }, plan: { disabled: true } },
  plugins: [{ package: SYSTEM_PLUGIN, options: { agent: RUN_AGENT } }],
  permissions: [
    { action: '*', resource: '*', effect: 'deny' },
    { action: `${WORKSPACE_SERVER}_*`, resource: '*', effect: 'allow' },
    { action: 'question', resource: '*', effect: 'allow' },
  ],
} as const;

/**
 * The server's own config: only the router's provider may be used, every built-in tool is denied, so a run has the
 * workspace's tools, the worker's own servers' tools and the question tool alone, and the system plugin sends the
 * run's system prompt in place of opencode's. The title agent is off, and so are the built-in primary agents, so an
 * attached TUI can't switch a session to opencode's prompt. Permission rules match last-first.
 *
 * @param localServers - The names of the worker's own servers, whose tools are allowed beside the workspace's.
 * @returns The config.
 */
export function globalConfig(localServers: readonly string[]): object {
  return {
    ...GLOBAL_SETTINGS,
    permissions: [
      ...GLOBAL_SETTINGS.permissions,
      ...localServers.map((name) => ({ action: `${name}_*`, resource: '*', effect: 'allow' })),
    ],
  };
}

/** One event from the server's stream. */
export interface OpenCodeEvent {
  type: string;
  data: Record<string, unknown>;
}

/** A request the server refused. */
export class OpenCodeRequestError extends Error {
  name = 'OpenCodeRequestError';
  /** The HTTP status it answered. */
  readonly status: number;
  /**
   * @param status - The HTTP status.
   * @param message - What was asked, and what the server said.
   */
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** A running server. */
export interface OpenCodeServer {
  /** Where it listens. */
  url: string;
  /** The environment a client of it (the TUI) runs with: its home folders and its password. */
  env: NodeJS.ProcessEnv;
  /**
   * Makes a request.
   *
   * @param method - The method.
   * @param path - The path, with its query.
   * @param [body] - The JSON body.
   * @returns The answer's JSON, or undefined for none.
   * @throws {OpenCodeRequestError} When it answers an error.
   */
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  /**
   * Hears one session's events until the returned function is called.
   *
   * @param sessionId - The session.
   * @param listener - Hears each event.
   * @returns Stops listening.
   */
  listen(sessionId: string, listener: (event: OpenCodeEvent) => void): () => void;
  /**
   * Hears that the server exited.
   *
   * @param listener - Hears why.
   * @returns Stops listening.
   */
  onExit(listener: (why: string) => void): () => void;
}

/** What the supervisor is built with. */
export interface OpenCodeSupervisorOptions {
  /** The `opencode` executable. */
  command: string;
  /** The worker's root. */
  root: string;
  /** The names of the worker's own servers, whose tools a run may call. */
  localServers: readonly string[];
  /** How long it may take to come up. */
  readyTimeoutMs: number;
  /** How long it gets after SIGTERM before it is killed. */
  killGraceMs: number;
}

/** The worker's one `opencode serve`. */
export interface OpenCodeSupervisor {
  /**
   * The server, started first when it isn't running.
   *
   * @returns The server, once it answers and its event stream is open.
   */
  ready(): Promise<OpenCodeServer>;
  /**
   * Stops it.
   *
   * @returns Resolves once it has exited.
   */
  stop(): Promise<void>;
}

/**
 * The query part that runs a request in a session's folder.
 *
 * @param directory - The folder.
 * @returns `location[directory]=<folder>`, encoded.
 */
export function locationQuery(directory: string): string {
  return `${encodeURIComponent('location[directory]')}=${encodeURIComponent(directory)}`;
}

/**
 * The environment the server and its clients run with.
 *
 * @param root - The worker's root.
 * @param password - The server's password.
 * @returns The worker's environment, with opencode's folders under `<root>/.opencode` and the password.
 */
function serverEnv(root: string, password: string): NodeJS.ProcessEnv {
  const home = join(root, OPENCODE_HOME);
  return {
    ...process.env,
    HOME: join(home, 'home'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
    [PASSWORD_VARIABLE]: password,
  };
}

/**
 * Writes the server's own config into its config folder.
 *
 * @param root - The worker's root.
 * @param localServers - The names of the worker's own servers.
 */
function writeGlobalConfig(root: string, localServers: readonly string[]): void {
  const folder = join(root, OPENCODE_HOME, 'config', 'opencode');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, OPENCODE_HOME, 'home'), { recursive: true });
  writeFileSync(join(folder, 'opencode.jsonc'), `${JSON.stringify(globalConfig(localServers), null, 2)}\n`);
}

/**
 * Reads SSE events from a response body.
 *
 * @param body - The body.
 * @param onEvent - Hears each event's parsed data.
 * @returns Resolves when the stream ends.
 */
async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: OpenCodeEvent) => void): Promise<void> {
  const decoder = new TextDecoder();
  let buffered = '';
  for await (const chunk of body) {
    buffered += decoder.decode(chunk, { stream: true }).replaceAll('\r\n', '\n');
    let end = buffered.indexOf('\n\n');
    while (end >= 0) {
      const block = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);
      end = buffered.indexOf('\n\n');
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice('data:'.length).trimStart())
        .join('\n');
      if (data === '') {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(data);
        if (typeof parsed === 'object' && parsed !== null && typeof Reflect.get(parsed, 'type') === 'string') {
          const event = parsed as { type: string; data?: unknown };
          const eventData = typeof event.data === 'object' && event.data !== null ? event.data : {};
          onEvent({ type: event.type, data: eventData as Record<string, unknown> });
        }
      } catch {
        console.warn('[ai-router-worker] opencode sent an event that is not JSON');
      }
    }
  }
}

/**
 * The session an event belongs to.
 *
 * @param event - The event.
 * @returns Its `sessionID`, or its form's, or undefined.
 */
function sessionOf(event: OpenCodeEvent): string | undefined {
  const direct = event.data.sessionID;
  if (typeof direct === 'string') {
    return direct;
  }
  const form = event.data.form;
  const formSession = typeof form === 'object' && form !== null ? Reflect.get(form, 'sessionID') : undefined;
  return typeof formSession === 'string' ? formSession : undefined;
}

/**
 * Builds the supervisor of the worker's `opencode serve`.
 *
 * @param options - The executable, the root, the start timeout and the kill grace.
 * @returns The supervisor.
 */
export function createOpenCodeSupervisor(options: OpenCodeSupervisorOptions): OpenCodeSupervisor {
  const { command, root, localServers, readyTimeoutMs, killGraceMs } = options;
  let starting: Promise<OpenCodeServer> | undefined;
  let child: ChildProcess | undefined;
  let isStopping = false;

  const start = async (): Promise<OpenCodeServer> => {
    writeGlobalConfig(root, localServers);
    const password = randomBytes(PASSWORD_BYTES).toString('base64url');
    const env = serverEnv(root, password);
    const auth = `Basic ${Buffer.from(`${AUTH_USER}:${password}`).toString('base64')}`;
    const listeners = new Map<string, Set<(event: OpenCodeEvent) => void>>();
    const exitListeners = new Set<(why: string) => void>();
    const events = new AbortController();
    const spawned = spawn(command, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
      cwd: root,
      env,
      // Its own process group: a Ctrl-C reaches the worker, which stops it.
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child = spawned;
    let isExited = false;
    let exitWhy = '';
    const exited = new Promise<string>((resolve) => {
      spawned.once('exit', (code, signal) => {
        isExited = true;
        exitWhy = `opencode serve exited with ${signal ?? `code ${code}`}`;
        events.abort();
        if (child === spawned) {
          child = undefined;
          starting = undefined;
        }
        if (!isStopping) {
          console.warn(`[ai-router-worker] ${exitWhy}`);
        }
        for (const listener of exitListeners) {
          listener(exitWhy);
        }
        resolve(exitWhy);
      });
      spawned.once('error', (error) => {
        isExited = true;
        exitWhy = `could not start opencode: ${error.message}`;
        resolve(exitWhy);
      });
    });
    spawned.stderr?.on('data', () => undefined);
    const url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`opencode serve said nowhere it listens within ${readyTimeoutMs} ms`)),
        readyTimeoutMs,
      );
      const lines = createInterface({ input: spawned.stdout as NodeJS.ReadableStream });
      lines.on('line', (line) => {
        const found = LISTENING.exec(line);
        if (found?.[1] !== undefined) {
          clearTimeout(timer);
          resolve(found[1].replace(/\/+$/, ''));
        }
      });
      void exited.then((why) => {
        clearTimeout(timer);
        reject(new Error(why));
      });
    });

    const request = async (method: string, path: string, body?: unknown): Promise<unknown> => {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: { authorization: auth, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new OpenCodeRequestError(response.status, `${method} ${path} answered ${response.status}: ${text}`);
      }
      return response.status === NO_CONTENT || text === '' ? undefined : JSON.parse(text);
    };

    const response = await fetch(`${url}/api/event`, {
      headers: { authorization: auth, accept: 'text/event-stream' },
      signal: events.signal,
    });
    if (!response.ok || response.body === null) {
      throw new Error(`opencode's event stream answered ${response.status}`);
    }
    const connected = new Promise<void>((resolve) => {
      void readEvents(response.body as ReadableStream<Uint8Array>, (event) => {
        if (event.type === CONNECTED) {
          resolve();
          return;
        }
        const sessionId = sessionOf(event);
        for (const listener of listeners.get(sessionId ?? '') ?? []) {
          listener(event);
        }
      })
        .catch((error) => {
          if (!events.signal.aborted) {
            console.warn(`[ai-router-worker] opencode's event stream broke: ${errorMessage(error)}`);
          }
        })
        .finally(() => {
          // A stream that ends while the server lives loses events: stop the server, so the runs end and the next
          // run starts a fresh one.
          if (!isExited && !isStopping) {
            console.warn("[ai-router-worker] opencode's event stream ended; restarting opencode");
            spawned.kill('SIGTERM');
          }
        });
    });
    await connected;
    console.log(`[ai-router-worker] opencode serve listening on ${url}`);
    return {
      url,
      env,
      request,
      listen: (sessionId, listener) => {
        const held = listeners.get(sessionId) ?? new Set();
        held.add(listener);
        listeners.set(sessionId, held);
        return () => {
          held.delete(listener);
          if (held.size === 0) {
            listeners.delete(sessionId);
          }
        };
      },
      onExit: (listener) => {
        if (isExited) {
          listener(exitWhy);
          return () => undefined;
        }
        exitListeners.add(listener);
        return () => exitListeners.delete(listener);
      },
    };
  };

  return {
    ready: () => {
      if (isStopping) {
        return Promise.reject(new Error('the worker is stopping'));
      }
      starting ??= start().catch((error) => {
        const failed = child;
        starting = undefined;
        failed?.kill('SIGKILL');
        throw error;
      });
      return starting;
    },
    stop: async () => {
      isStopping = true;
      const running = child;
      if (running === undefined || running.exitCode !== null) {
        return;
      }
      const exited = new Promise((resolve) => running.once('exit', resolve));
      running.kill('SIGTERM');
      const force = setTimeout(() => running.kill('SIGKILL'), killGraceMs);
      force.unref();
      await exited;
      clearTimeout(force);
    },
  };
}
