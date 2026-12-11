import {
  type McpPool,
  type Prompt,
  type Resource,
  type ResourceTemplate,
  serversWith,
} from '@cubicecho/agent-mcp-pool';
import { ProtocolError, ProtocolErrorCode } from '@cubicecho/mcp-host';
import { TOOLS_DEFAULTS } from '../defaults.ts';
import { type NamedServer, namespaced, type Routed, routeName } from './namespace.ts';

// A workspace's prompts and resources: its servers' own, each namespaced `<server>__`, and a get or read routed back
// to the server in front of the name. A completion is routed the same way, by the prompt or template it is for. Only
// the workspace's servers are ever asked.

/** The SDK client the pool hands `use()`. */
type PoolClient = Parameters<Parameters<McpPool['use']>[1]>[0];

/** What `prompts/get` answers. */
export type GetPromptResult = Awaited<ReturnType<PoolClient['getPrompt']>>;

/** What `resources/read` answers. */
export type ReadResourceResult = Awaited<ReturnType<PoolClient['readResource']>>;

/** What `completion/complete` is asked. */
export type CompleteParams = Parameters<PoolClient['complete']>[0];

/** What `completion/complete` answers. */
export type CompleteResult = Awaited<ReturnType<PoolClient['complete']>>;

/** The type of a completion's ref that names a prompt; the other kind names a resource template. */
const PROMPT_REF = 'ref/prompt';

/** The answer for a server that does not complete: nothing to suggest. */
const NO_COMPLETION: CompleteResult = { completion: { values: [], total: 0, hasMore: false } };

/** A workspace's prompts and resources, for one request. */
export interface WorkspacePrompts {
  /** Every prompt of the workspace's servers, as `<server>__<prompt>`. */
  listPrompts(): Promise<Prompt[]>;
  /** Expands one of them on its server. */
  getPrompt(name: string, args: Record<string, string> | undefined, signal: AbortSignal): Promise<GetPromptResult>;
  /** Every resource of the workspace's servers, its URI as `<server>__<uri>`. */
  listResources(): Promise<Resource[]>;
  /** Every resource template of the workspace's servers, as `<server>__<template>`. */
  listResourceTemplates(): Promise<ResourceTemplate[]>;
  /** Reads one resource on its server; the URIs in the answer come back namespaced as they were asked. */
  readResource(uri: string, signal: AbortSignal): Promise<ReadResourceResult>;
  /**
   * Completes an argument of a prompt (`<server>__<prompt>`) or a variable of a template (`<server>__<template>`) on
   * its server, which is asked with its own name. A server that does not complete suggests nothing.
   */
  complete(params: CompleteParams, signal: AbortSignal): Promise<CompleteResult>;
}

/**
 * Builds a workspace's prompts and resources over the pool.
 *
 * @param pool - The pool of every server.
 * @param servers - The workspace's servers, connected.
 * @returns Its prompts and resources.
 */
export function workspacePrompts(pool: McpPool, servers: readonly NamedServer[]): WorkspacePrompts {
  const scope = servers.map(({ id }) => id);
  const nameOf = new Map(servers.map(({ id, name }) => [id, name]));

  /**
   * Names a listing's server, logging one that failed to answer so the rest are still listed.
   *
   * @param entry - One server's listing.
   * @returns Its name, or undefined when the listing failed.
   */
  const listed = (entry: { serverId: string; error?: string }): string | undefined => {
    if (entry.error !== undefined) {
      console.error(`[tools] ${nameOf.get(entry.serverId) ?? entry.serverId} did not list: ${entry.error}`);
      return undefined;
    }
    return nameOf.get(entry.serverId);
  };

  /**
   * Finds the server a namespaced name belongs to.
   *
   * @param full - The name or URI as the client sent it.
   * @param kind - What it names, for the refusal.
   * @returns The server and its own name.
   * @throws A `ProtocolError` (invalid params) when none of the workspace's servers is in front of it.
   */
  const route = (full: string, kind: 'prompt' | 'resource'): Routed => {
    const routed = routeName(full, servers);
    if (routed === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `This workspace has no ${kind} ${full}.`);
    }
    return routed;
  };

  return {
    listPrompts: async () => {
      const all = await pool.prompts({ servers: scope });
      return all.flatMap((entry) => {
        const server = listed(entry);
        return server === undefined
          ? []
          : entry.prompts.map((prompt) => ({ ...prompt, name: namespaced(server, prompt.name) }));
      });
    },

    getPrompt: (full, args, signal) => {
      const { server, name } = route(full, 'prompt');
      return pool.use(server.id, (client) =>
        client.getPrompt({ name, arguments: args }, { signal, timeout: TOOLS_DEFAULTS.callTimeoutMs }),
      );
    },

    listResources: async () => {
      const all = await pool.resources({ servers: scope });
      return all.flatMap((entry) => {
        const server = listed(entry);
        return server === undefined
          ? []
          : entry.resources.map((resource) => ({ ...resource, uri: namespaced(server, resource.uri) }));
      });
    },

    listResourceTemplates: async () => {
      const all = await pool.resources({ servers: scope });
      return all.flatMap((entry) => {
        const server = listed(entry);
        return server === undefined
          ? []
          : entry.templates.map((template) => ({
              ...template,
              uriTemplate: namespaced(server, template.uriTemplate),
            }));
      });
    },

    readResource: async (full, signal) => {
      const { server, name } = route(full, 'resource');
      const result = await pool.use(server.id, (client) =>
        client.readResource({ uri: name }, { signal, timeout: TOOLS_DEFAULTS.callTimeoutMs }),
      );
      return {
        ...result,
        contents: result.contents.map((content) => ({ ...content, uri: namespaced(server.name, content.uri) })),
      };
    },

    complete: async (params, signal) => {
      const { ref } = params;
      const isPrompt = ref.type === PROMPT_REF;
      const { server, name } = route(isPrompt ? ref.name : ref.uri, isPrompt ? 'prompt' : 'resource');
      const completes = serversWith(pool.state(), 'completions').some(({ id }) => id === server.id);
      if (!completes) {
        return NO_COMPLETION;
      }
      const own = isPrompt ? { ...ref, name } : { ...ref, uri: name };
      return pool.use(server.id, (client) =>
        client.complete({ ...params, ref: own }, { signal, timeout: TOOLS_DEFAULTS.callTimeoutMs }),
      );
    },
  };
}
