import { performance } from 'node:perf_hooks';
import type { McpPool, Prompt, Resource, ResourceTemplate } from '@cubicecho/agent-mcp-pool';
import { ServerIsolation } from '../servers/vocabulary.ts';

// Trying a server from its page: listing what it offers, and calling one tool, reading one resource or getting one
// prompt by hand. Every request goes through the tools door's pool, so a tool call counts in the server's runtime. A
// server isolated by handle runs each try on an instance of its own, opened and closed by the try, so it never sees or
// changes the state a session's instance holds.

/** What a server's question during a try is answered: nobody is there to ask. */
const DECLINED = { action: 'decline' } as const;

/** The server a try is for, as GraphQL read it. */
export interface TrialServer {
  id: string;
  isolation: ServerIsolation;
}

/** One tool a server offers, with the schema its arguments are checked against. */
export interface OfferedTool {
  name: string;
  title: string | null;
  description: string;
  /** The tool's JSON Schema for its arguments, as the server gave it. */
  inputSchema: Record<string, unknown>;
}

/** One prompt a server offers, every argument saying whether it is required. */
export interface OfferedPrompt extends Omit<Prompt, 'arguments'> {
  arguments: Array<{ name: string; description?: string | undefined; required: boolean }>;
}

/** What a server offers, read from its shared instance. */
export interface ServerOffer {
  tools: OfferedTool[];
  resources: Resource[];
  resourceTemplates: ResourceTemplate[];
  prompts: OfferedPrompt[];
  /** Why it could not be listed, whole or in part. Null when every list was read. */
  error: string | null;
}

/** What one try answered: the server's result, or why there is none, and how long it took. */
export interface Trial {
  /** The MCP result as the server sent it. Null when the try failed. */
  result: unknown;
  /** How long the try took, in whole milliseconds, an instance's start included. */
  durationMs: number;
  /** Why the try failed: the server's refusal, a timeout, a connection that would not open. Null when it answered. */
  error: string | null;
}

/** Lists and tries a server's tools, resources and prompts: what GraphQL is given of the tools door's pool. */
export interface ServerTrials {
  /**
   * Lists what a server offers, connecting its shared instance when it is not yet.
   *
   * @returns Its tools, resources, templates and prompts. A server that can't be reached answers empty lists and why.
   */
  offerOf(server: TrialServer): Promise<ServerOffer>;
  /** Calls one of a server's tools, by the name the server gives it. A tool's own `isError` result is a result. */
  callTool(server: TrialServer, name: string, args: Record<string, unknown>): Promise<Trial>;
  /** Reads one of a server's resources, by its own URI. */
  readResource(server: TrialServer, uri: string): Promise<Trial>;
  /** Gets one of a server's prompts with its arguments. */
  getPrompt(server: TrialServer, name: string, args: Record<string, string>): Promise<Trial>;
}

/** The part of the pool a try uses. */
export type TrialPool = Pick<McpPool, 'sync' | 'use' | 'state' | 'describe' | 'call' | 'prompts' | 'resources'>;

/** What the trials are built over. */
export interface TrialDeps {
  pool: TrialPool;
  /**
   * Runs a try on an instance of its own of a server isolated by handle, under a pool key the server's runtime counts
   * as its own, and closes the instance after.
   */
  withOwnInstance<T>(serverId: string, run: (key: string) => Promise<T>): Promise<T>;
  /** How long a resource read or prompt get may take, as a tool call may. */
  callTimeoutMs: number;
}

/**
 * Words what was thrown.
 *
 * @param error - What was thrown.
 * @returns Its message.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Times a try, turning a failure into its message.
 *
 * @param run - The try.
 * @returns Its result, or why it failed, and how long it took.
 */
async function timed(run: () => Promise<unknown>): Promise<Trial> {
  const started = performance.now();
  const durationMs = () => Math.round(performance.now() - started);
  try {
    const result = await run();
    return { result, durationMs: durationMs(), error: null };
  } catch (error) {
    return { result: null, durationMs: durationMs(), error: messageOf(error) };
  }
}

/**
 * Builds the trials over the tools door's pool.
 *
 * @param deps - The pool, how to run on an instance of one's own, and the call timeout.
 * @returns The trials.
 */
export function createServerTrials({ pool, withOwnInstance, callTimeoutMs }: TrialDeps): ServerTrials {
  /**
   * Readies the instance a try runs on: the shared one, or one of its own for a server isolated by handle.
   *
   * @param server - The server.
   * @param run - The try, given the pool key of the instance.
   * @returns What the try answered.
   */
  const onInstance = async <T>(server: TrialServer, run: (key: string) => Promise<T>): Promise<T> => {
    if (server.isolation === ServerIsolation.Handle) {
      return withOwnInstance(server.id, async (key) => {
        await pool.use(key, async () => undefined);
        return run(key);
      });
    }
    await pool.sync();
    await pool.use(server.id, async () => undefined);
    return run(server.id);
  };

  return {
    offerOf: async (server) => {
      try {
        await pool.sync();
        await pool.use(server.id, async () => undefined);
      } catch (error) {
        return { tools: [], resources: [], resourceTemplates: [], prompts: [], error: messageOf(error) };
      }
      const scope = { servers: [server.id] };
      const listed = pool.state().find(({ id }) => id === server.id)?.tools ?? [];
      const tools = listed.flatMap(({ qualified }): OfferedTool[] => {
        const info = pool.describe(qualified, scope);
        return info === undefined
          ? []
          : [
              {
                name: info.name,
                title: info.title ?? null,
                description: info.description,
                inputSchema: info.inputSchema,
              },
            ];
      });
      const [prompts, resources] = await Promise.all([pool.prompts(scope), pool.resources(scope)]);
      const errors = [...prompts, ...resources].flatMap(({ error }) => (error === undefined ? [] : [error]));
      return {
        tools,
        prompts: prompts.flatMap((entry) =>
          entry.prompts.map((prompt) => ({
            ...prompt,
            arguments: (prompt.arguments ?? []).map((argument) => ({
              ...argument,
              required: argument.required ?? false,
            })),
          })),
        ),
        resources: resources.flatMap((entry) => entry.resources),
        resourceTemplates: resources.flatMap((entry) => entry.templates),
        error: errors.length === 0 ? null : errors.join('\n'),
      };
    },

    callTool: (server, name, args) =>
      timed(() =>
        onInstance(server, async (key) => {
          const qualified = pool
            .state()
            .find(({ id }) => id === key)
            ?.tools.find((tool) => tool.name === name)?.qualified;
          if (qualified === undefined) {
            throw new Error(`The server has no tool ${name}.`);
          }
          // Through `call`, so the pool counts it as the server's runtime reads it. A try has no client to put a
          // server's question to, so it is declined at once rather than left waiting.
          return pool.call(qualified, args, { servers: [key], raw: true, onElicit: () => DECLINED });
        }),
      ),

    readResource: (server, uri) =>
      timed(() =>
        onInstance(server, (key) =>
          pool.use(key, (client) => client.readResource({ uri }, { timeout: callTimeoutMs })),
        ),
      ),

    getPrompt: (server, name, args) =>
      timed(() =>
        onInstance(server, (key) =>
          pool.use(key, (client) => client.getPrompt({ name, arguments: args }, { timeout: callTimeoutMs })),
        ),
      ),
  };
}
