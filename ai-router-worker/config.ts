import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { hostname } from 'node:os';
import { delimiter, join } from 'node:path';
import { errorMessage } from '@cubicecho/agent-core';
import { fromMcpServersJson, type McpServerConfig, validateServers } from '@cubicecho/agent-mcp-pool/servers';
import { z } from 'zod';
import { Harness, type OfferedHarness } from '../protocol/worker.ts';
import {
  CLAUDE_HARNESS_DEFAULTS,
  KEPT_TERMINAL_DEFAULTS,
  type KeptTerminalSettings,
  WORKER_DEFAULTS,
} from './defaults.ts';
import { WORKSPACE_SERVER as CLAUDE_WORKSPACE_SERVER } from './harness/claude-transcript.ts';
import { WORKSPACE_SERVER as OPENCODE_WORKSPACE_SERVER } from './harness/opencode-server.ts';
import { workerVersion } from './version.ts';

/** Where a Linux machine keeps its stable id. Mounted read-only into a container, it groups the machine's workers. */
const MACHINE_ID_FILE = '/etc/machine-id';
/** The executable the `claude` harness runs. */
const CLAUDE_COMMAND = 'claude';
/** The executable the `opencode` harness runs. */
const OPENCODE_COMMAND = 'opencode';
/** The value of `WORKER_ENABLE_CLAUDE` or `WORKER_ENABLE_OPENCODE` that keeps the harness off. */
const DISABLED = '0';
/** The native module the `claude` harness runs Claude Code's terminal in. */
const PTY_MODULE = 'node-pty';
/** The permission modes Claude Code takes. */
const PERMISSION_MODES = ['default', 'manual', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'] as const;
/** The names the workspace's own server has in the `claude` and `opencode` harnesses, which no local server may take. */
const RESERVED_SERVER_NAMES: readonly string[] = [CLAUDE_WORKSPACE_SERVER, OPENCODE_WORKSPACE_SERVER];

/** What the worker runs with, read from its environment. */
export interface WorkerConfig {
  /** The app, with no trailing slash. `AI_ROUTER_URL`. */
  appUrl: string;
  /** This worker's name. `WORKER_NAME`. */
  name: string;
  /** The machine it runs on. `WORKER_MACHINE`. */
  machine: string;
  /** The workspaces it serves, or null for any. `WORKER_WORKSPACES`. */
  workspaces: string[] | null;
  /** The most runs at once. `WORKER_MAX_RUNS`. */
  maxRuns: number;
  /** The working directory of every run. `WORKER_ROOT`. */
  root: string;
  /** The harnesses it offers in its hello. */
  harnesses: OfferedHarness[];
  /**
   * How it runs the `claude` harness, or null when it doesn't offer it: the executable found on `PATH`,
   * `WORKER_CLAUDE_PERMISSION_MODE`, `WORKER_CLAUDE_IDLE_CLOSE_MS` and `WORKER_CLAUDE_MAX_KEPT_SESSIONS`.
   */
  claude: ClaudeConfig | null;
  /**
   * How it runs the `opencode` harness, or null when it doesn't offer it: the executable found on `PATH`,
   * `WORKER_OPENCODE_IDLE_CLOSE_MS` and `WORKER_OPENCODE_MAX_KEPT_SESSIONS`.
   */
  opencode: OpenCodeConfig | null;
  /**
   * The worker's own MCP servers, offered to its runs beside the workspace's: the enabled ones of the `mcpServers`
   * file `WORKER_SERVERS` names, with `${WORKER_ROOT}` filled in. Empty when it is unset. Only their names leave the
   * worker, in its hello.
   */
  localServers: McpServerConfig[];
  /** The worker's version, said in its hello. */
  version: string;
}

/** How the worker runs the `claude` harness. */
export interface ClaudeConfig {
  /** The `claude` executable. */
  command: string;
  /** Claude Code's `--permission-mode`. */
  permissionMode: string;
  /** How long Claude Code is kept open after a run with nothing in it, and how many may be. */
  kept: KeptTerminalSettings;
}

/** How the worker runs the `opencode` harness. */
export interface OpenCodeConfig {
  /** The `opencode` executable. */
  command: string;
  /** How long its TUI is kept open after a run with nothing in it, and how many may be. */
  kept: KeptTerminalSettings;
}

/** The worker's environment was set wrong; the message says how to fix it. */
export class WorkerConfigError extends Error {
  name = 'WorkerConfigError';
}

/**
 * Reads the worker's config from its environment.
 *
 * @param env - The environment.
 * @returns The config.
 * @throws {WorkerConfigError} When `AI_ROUTER_URL` is missing or not a URL, a number it reads is not a whole number
 * above 0, or the `WORKER_SERVERS` file can't be read or holds a server that can't be run.
 */
export function readWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const appUrl = readAppUrl(env.AI_ROUTER_URL);
  const host = hostname();
  const claude = readClaude(env);
  const harnesses: OfferedHarness[] = [{ name: Harness.AgentCore, models: [] }];
  if (claude !== null) {
    harnesses.push({ name: Harness.Claude, models: [...CLAUDE_HARNESS_DEFAULTS.models] });
  }
  const opencode = readOpenCode(env);
  if (opencode !== null) {
    // Any model: opencode calls the router's `/v1`, as agent-core does.
    harnesses.push({ name: Harness.OpenCode, models: [] });
  }
  const root = nonEmpty(env.WORKER_ROOT) ?? process.cwd();
  return {
    appUrl,
    name: nonEmpty(env.WORKER_NAME) ?? host,
    machine: nonEmpty(env.WORKER_MACHINE) ?? readMachineId() ?? host,
    workspaces: readWorkspaces(env.WORKER_WORKSPACES),
    maxRuns: readCount('WORKER_MAX_RUNS', env.WORKER_MAX_RUNS, WORKER_DEFAULTS.maxRuns),
    root,
    harnesses,
    claude,
    opencode,
    localServers: readLocalServers(env.WORKER_SERVERS, root),
    version: workerVersion(),
  };
}

/**
 * The value, or nothing when it is absent or blank.
 *
 * @param value - An environment variable.
 * @returns It trimmed, or undefined.
 */
function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Reads `AI_ROUTER_URL`.
 *
 * @param value - Its value.
 * @returns The URL with no trailing slash.
 * @throws {WorkerConfigError} When it is missing or not an http(s) URL.
 */
function readAppUrl(value: string | undefined): string {
  const parsed = z.url({ protocol: /^https?$/ }).safeParse(nonEmpty(value));
  if (!parsed.success) {
    throw new WorkerConfigError('Set AI_ROUTER_URL to the app\'s address, such as "http://ai-router.lan:3000".');
  }
  return parsed.data.replace(/\/+$/, '');
}

/**
 * Reads whether and how the worker offers the `claude` harness.
 *
 * @param env - The environment.
 * @returns The executable, the permission mode and how long and how many Claude Codes are kept open, or null when
 * `claude` is not on `PATH`, node-pty is not installed, or `WORKER_ENABLE_CLAUDE` is `0`.
 * @throws {WorkerConfigError} When `WORKER_CLAUDE_PERMISSION_MODE` is not one of Claude Code's modes, or
 * `WORKER_CLAUDE_IDLE_CLOSE_MS` or `WORKER_CLAUDE_MAX_KEPT_SESSIONS` is not a whole number above 0.
 */
function readClaude(env: NodeJS.ProcessEnv): WorkerConfig['claude'] {
  const command = findOnPath(CLAUDE_COMMAND, env.PATH ?? '');
  const isOff = env.WORKER_ENABLE_CLAUDE?.trim() === DISABLED;
  if (command === undefined || isOff) {
    return null;
  }
  try {
    createRequire(import.meta.url).resolve(PTY_MODULE);
  } catch {
    console.warn(`[ai-router-worker] found ${command}, but ${PTY_MODULE} is not installed: not offering claude`);
    return null;
  }
  const given = nonEmpty(env.WORKER_CLAUDE_PERMISSION_MODE) ?? CLAUDE_HARNESS_DEFAULTS.permissionMode;
  const parsed = z.enum(PERMISSION_MODES).safeParse(given);
  if (!parsed.success) {
    throw new WorkerConfigError(
      `Set WORKER_CLAUDE_PERMISSION_MODE to one of ${PERMISSION_MODES.join(', ')}, not "${given}".`,
    );
  }
  return {
    command,
    permissionMode: parsed.data,
    kept: readKept(env, 'WORKER_CLAUDE'),
  };
}

/**
 * Reads how long a terminal harness keeps a task's terminal open after its run, and how many it keeps.
 *
 * @param env - The environment.
 * @param prefix - The harness's variables: `<prefix>_IDLE_CLOSE_MS` and `<prefix>_MAX_KEPT_SESSIONS`.
 * @returns The settings, `KEPT_TERMINAL_DEFAULTS` where unset.
 * @throws {WorkerConfigError} When either is not a whole number above 0.
 */
function readKept(env: NodeJS.ProcessEnv, prefix: 'WORKER_CLAUDE' | 'WORKER_OPENCODE'): KeptTerminalSettings {
  const idleClose = `${prefix}_IDLE_CLOSE_MS`;
  const maxKept = `${prefix}_MAX_KEPT_SESSIONS`;
  return {
    idleCloseMs: readCount(idleClose, env[idleClose], KEPT_TERMINAL_DEFAULTS.idleCloseMs),
    maxKeptSessions: readCount(maxKept, env[maxKept], KEPT_TERMINAL_DEFAULTS.maxKeptSessions),
  };
}

/**
 * Reads whether the worker offers the `opencode` harness.
 *
 * @param env - The environment.
 * @returns The executable and how long and how many attached TUIs are kept open, or null when `opencode` is not on
 * `PATH` or `WORKER_ENABLE_OPENCODE` is `0`. Without node-pty it is still offered; only Attach is missing.
 * @throws {WorkerConfigError} When `WORKER_OPENCODE_IDLE_CLOSE_MS` or `WORKER_OPENCODE_MAX_KEPT_SESSIONS` is not a
 * whole number above 0.
 */
function readOpenCode(env: NodeJS.ProcessEnv): WorkerConfig['opencode'] {
  const command = findOnPath(OPENCODE_COMMAND, env.PATH ?? '');
  const isOff = env.WORKER_ENABLE_OPENCODE?.trim() === DISABLED;
  return command === undefined || isOff ? null : { command, kept: readKept(env, 'WORKER_OPENCODE') };
}

/**
 * Reads `WORKER_WORKSPACES`.
 *
 * @param value - Its value: workspace slugs, comma-separated.
 * @returns The slugs, or null for any workspace when it is unset or empty.
 */
function readWorkspaces(value: string | undefined): string[] | null {
  const workspaces = (value ?? '')
    .split(',')
    .map((workspace) => workspace.trim())
    .filter((workspace) => workspace !== '');
  return workspaces.length === 0 ? null : workspaces;
}

/**
 * Reads the worker's own MCP servers from the file `WORKER_SERVERS` names.
 *
 * @param path - Its value: the path of a JSON file in the `mcpServers` shape Claude Code and most server READMEs use.
 * @param root - The worker's root, put in for `${WORKER_ROOT}`. No other variable is filled in.
 * @returns The enabled servers, or none when it is unset.
 * @throws {WorkerConfigError} When the file can't be read or parsed, a server can't be run as written, or one has a
 * name the workspace's own server has.
 */
export function readLocalServers(path: string | undefined, root: string): McpServerConfig[] {
  const file = nonEmpty(path);
  if (file === undefined) {
    return [];
  }
  const rows = parseServersFile(file, root);
  const reserved = rows
    .filter((row) => RESERVED_SERVER_NAMES.includes(row.id))
    .map((row) => `${row.id}: the workspace's own server has that name; give it another`);
  const problems = [...validateServers(rows), ...reserved];
  if (problems.length > 0) {
    throw new WorkerConfigError(`Fix the servers in ${file} (WORKER_SERVERS): ${problems.join('; ')}.`);
  }
  return rows.filter((row) => row.enabled);
}

/**
 * Reads and parses the `WORKER_SERVERS` file.
 *
 * @param file - Its path.
 * @param root - What `${WORKER_ROOT}` stands for.
 * @returns Its servers, enabled or not.
 * @throws {WorkerConfigError} When it can't be read, is not JSON, or holds no server.
 */
function parseServersFile(file: string, root: string): McpServerConfig[] {
  try {
    return fromMcpServersJson(readFileSync(file, 'utf8'), { env: { WORKER_ROOT: root } });
  } catch (error) {
    throw new WorkerConfigError(`Set WORKER_SERVERS to an mcpServers JSON file: ${file}: ${errorMessage(error)}`);
  }
}

/**
 * Reads a variable that holds a whole number above 0.
 *
 * @param name - The variable's name, for the error.
 * @param value - Its value.
 * @param fallback - The number when it is unset.
 * @returns The number.
 * @throws {WorkerConfigError} When it is set to anything but a whole number above 0.
 */
function readCount(name: string, value: string | undefined, fallback: number): number {
  const given = nonEmpty(value);
  if (given === undefined) {
    return fallback;
  }
  const parsed = z.coerce.number().int().positive().safeParse(given);
  if (!parsed.success) {
    throw new WorkerConfigError(`Set ${name} to a whole number above 0, not "${given}".`);
  }
  return parsed.data;
}

/**
 * Reads the machine's id.
 *
 * @returns The contents of `/etc/machine-id`, or undefined where it can't be read.
 */
function readMachineId(): string | undefined {
  try {
    return nonEmpty(readFileSync(MACHINE_ID_FILE, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Finds an executable on a `PATH`.
 *
 * @param command - Its name.
 * @param path - The `PATH` value.
 * @returns Its full path, or undefined when no directory holds it.
 */
export function findOnPath(command: string, path: string): string | undefined {
  for (const directory of path.split(delimiter)) {
    if (directory === '') {
      continue;
    }
    const candidate = join(directory, command);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here: try the next directory.
    }
  }
  return undefined;
}
