import { SEPARATOR } from '@cubicecho/agent-mcp-pool';
import type { CallToolResult, Tool } from '@cubicecho/mcp-host';
import { z } from 'zod';
import { TOOL_LOADER_DEFAULTS, type ToolLoaderSettings } from '../defaults.ts';
import { searchTools, type ToolMatch } from './tool-search.ts';
import type { WorkspaceOffer } from './workspace-tools.ts';

/** Finds a workspace's tools by what a task is about. */
export const SEARCH_TOOLS = 'search_tools';
/** Gives tools' full definitions, by name. */
export const LOAD_TOOLS = 'load_tools';
/** Calls one of the workspace's tools by name. */
export const CALL_TOOL = 'call_tool';

/**
 * Asks Claude Code to keep a tool's definition in context, not deferred behind its tool search: the loader's three
 * tools are the whole list, and a client that has to search for `call_tool` before calling it loses the round trip
 * the loader saves.
 */
const ALWAYS_LOAD = { 'anthropic/alwaysLoad': true };

/** What a loader door tells its clients, ahead of its servers' own instructions. */
export const LOADER_INSTRUCTIONS = `This endpoint holds many tools but lists only three. At the start of every task, before answering, call \`${SEARCH_TOOLS}\` with what the task is about, even when you think you know the answer: the tool you need is not in your tool list. \`${LOAD_TOOLS}\` gives the full definition of the tools it found, and \`${CALL_TOOL}\` calls one by name with its arguments. A tool whose definition is already in your context can be called with \`${CALL_TOOL}\` straight away.`;

/** How much `search_tools` says about each match. */
export const SearchDetail = {
  /** Names only: the cheapest look over many matches. */
  Name: 'name',
  /** `name: description`, and a clear winner's definition. The default. */
  Summary: 'summary',
  /** Every match's definition, ready for `call_tool` with no `load_tools`. */
  Full: 'full',
} as const;
export type SearchDetail = (typeof SearchDetail)[keyof typeof SearchDetail];

const searchArgs = z.object({
  query: z.string().min(1),
  limit: z.number().int().positive().optional(),
  detail: z.enum([SearchDetail.Name, SearchDetail.Summary, SearchDetail.Full]).optional(),
});
const loadArgs = z.object({ names: z.array(z.string()).min(1) });
const callArgs = z.object({ name: z.string().min(1), arguments: z.record(z.string(), z.unknown()).optional() });

/**
 * Finds a tool by its full `<server>__<tool>` name, or by its bare name when only one server has a tool by it.
 *
 * @param tools - The workspace's tools.
 * @param name - The name a client gave.
 * @returns The tool, or undefined when none, or more than one, goes by it.
 */
export function toolNamed(tools: readonly Tool[], name: string): Tool | undefined {
  const exact = tools.find((tool) => tool.name === name);
  if (exact !== undefined) {
    return exact;
  }
  const bare = tools.filter((tool) => tool.name.endsWith(`${SEPARATOR}${name}`));
  return bare.length === 1 ? bare[0] : undefined;
}

/**
 * Says which servers a workspace's tools come from, so a client sees what there is to search for: each server with its
 * tool count and its first few tools' full names, ready for `load_tools` and `call_tool`, as one line.
 *
 * @param tools - The workspace's tools, each `<server>__<tool>`.
 * @param settings - How many servers, and names of each, to give.
 * @returns The overview, or an empty string for a workspace with no tools.
 */
export function overviewOf(
  tools: readonly Tool[],
  { overviewServers, overviewNamesPerServer }: ToolLoaderSettings,
): string {
  const byServer = new Map<string, string[]>();
  for (const { name } of tools) {
    const split = name.indexOf(SEPARATOR);
    const server = split === -1 ? '' : name.slice(0, split);
    byServer.set(server, [...(byServer.get(server) ?? []), name]);
  }
  const servers = [...byServer].sort(([a], [b]) => a.localeCompare(b));
  const listed = servers.slice(0, overviewServers).map(([server, names]) => {
    const shown = names.slice(0, overviewNamesPerServer).join(', ');
    const more = names.length > overviewNamesPerServer ? ', …' : '';
    return `${server === '' ? '(no server)' : server} (${names.length}: ${shown}${more})`;
  });
  const rest = servers.length - listed.length;
  return listed.length === 0 ? '' : `${listed.join('; ')}${rest > 0 ? `; and ${rest} more servers` : ''}`;
}

/**
 * Lists the three tools a loader door offers in place of the workspace's.
 *
 * @param settings - The loader's settings, for the limits the definitions state.
 * @param overview - What the workspace's servers offer, from {@link overviewOf}.
 * @returns Their definitions.
 */
function loaderTools(settings: ToolLoaderSettings, overview: string): Tool[] {
  const { searchLimit, maxPerCall } = settings;
  const servers = overview === '' ? '' : ` Servers here, with their tool counts and first tools: ${overview}.`;
  return [
    {
      name: SEARCH_TOOLS,
      description: `Find this endpoint's tools by what a task is about. Answers the best matches, best first, one per line as \`name: description\`. When one match clearly beats the rest, its full definition comes with it, ready for \`${CALL_TOOL}\`.${servers}`,
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What the task is about, in a few words or the request itself.' },
          limit: {
            type: 'integer',
            description: `Most matches to answer: ${searchLimit} unless given, ${maxPerCall} at most.`,
          },
          detail: {
            type: 'string',
            enum: [SearchDetail.Name, SearchDetail.Summary, SearchDetail.Full],
            description:
              "`name`: names only. `summary` (the default): name and description, and a clear winner's definition. `full`: every match's definition.",
          },
        },
        required: ['query'],
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: ALWAYS_LOAD,
    },
    {
      name: LOAD_TOOLS,
      description: `Give the full definitions (description and input schema) of tools \`${SEARCH_TOOLS}\` found, by name, for \`${CALL_TOOL}\`.`,
      inputSchema: {
        type: 'object',
        properties: {
          names: { type: 'array', items: { type: 'string' }, description: `The tools' names, ${maxPerCall} at most.` },
        },
        required: ['names'],
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: ALWAYS_LOAD,
    },
    {
      name: CALL_TOOL,
      description: `Call one of this endpoint's tools by its name, with arguments that follow its input schema (from \`${LOAD_TOOLS}\`). Answers what the tool answered.`,
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The tool, as named by search_tools.' },
          arguments: { type: 'object', description: "The tool's arguments." },
        },
        required: ['name'],
      },
      _meta: ALWAYS_LOAD,
    },
  ];
}

/**
 * Writes a tool's definition as a client would have listed it.
 *
 * @param tool - The tool.
 * @returns Its name, description and input schema as JSON.
 */
export function definitionOf(tool: Tool): string {
  return JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema });
}

/**
 * Answers with text, and the same as structured content.
 *
 * @param text - The text.
 * @param structuredContent - The data.
 * @param isError - Whether it is a refusal.
 * @returns The result.
 */
function answered(text: string, structuredContent: Record<string, unknown>, isError = false): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent, ...(isError ? { isError } : {}) };
}

/**
 * Whether a search's best match outranks the rest enough to be given whole.
 *
 * @param matches - The matches, best first.
 * @param ratio - How many times the second's score the best one's must be.
 * @returns Whether it does.
 */
function isClearWinner(matches: readonly ToolMatch[], ratio: number): boolean {
  const [best, second] = matches;
  return best !== undefined && (second === undefined || best.score >= ratio * second.score);
}

/**
 * Answers `search_tools`.
 *
 * @param tools - The workspace's tools.
 * @param args - The call's arguments.
 * @param settings - The loader's settings.
 * @returns The matches, best first, as the call's `detail` asks.
 */
function search(
  tools: readonly Tool[],
  args: z.infer<typeof searchArgs>,
  settings: ToolLoaderSettings,
): CallToolResult {
  const limit = Math.min(args.limit ?? settings.searchLimit, settings.maxPerCall);
  const matches = searchTools(tools, args.query, limit);
  if (matches.length === 0) {
    return answered(`No tool matches "${args.query}". Try other words for what the task does.`, { tools: [] });
  }
  const detail = args.detail ?? SearchDetail.Summary;
  const winner = isClearWinner(matches, settings.autoLoadRatio) ? matches.slice(0, 1) : [];
  const loaded = detail === SearchDetail.Full ? matches : detail === SearchDetail.Summary ? winner : [];
  const lines = matches.map(({ tool }) =>
    detail === SearchDetail.Name ? tool.name : `${tool.name}: ${tool.description ?? ''}`,
  );
  const definitions = loaded.map(({ tool }) => definitionOf(tool));
  const text = [
    lines.join('\n'),
    ...(definitions.length === 0 ? [] : [`\nLoaded, ready for ${CALL_TOOL}:`, ...definitions]),
  ].join('\n');
  const loadedNames = new Set(loaded.map(({ tool }) => tool.name));
  return answered(text, {
    tools: matches.map(({ tool }) => ({
      name: tool.name,
      ...(detail === SearchDetail.Name ? {} : { description: tool.description ?? '' }),
      ...(loadedNames.has(tool.name) ? { inputSchema: tool.inputSchema } : {}),
    })),
  });
}

/**
 * Answers `load_tools`.
 *
 * @param tools - The workspace's tools.
 * @param args - The call's arguments.
 * @param settings - The loader's settings.
 * @returns The definitions found, and the names that are no tool.
 */
function load(tools: readonly Tool[], args: z.infer<typeof loadArgs>, settings: ToolLoaderSettings): CallToolResult {
  const names = [...new Set(args.names)].slice(0, settings.maxPerCall);
  const found = [...new Set(names.flatMap((name) => toolNamed(tools, name) ?? []))];
  const missing = names.filter((name) => toolNamed(tools, name) === undefined);
  const text = [
    ...found.map(definitionOf),
    ...(missing.length === 0
      ? []
      : [`No such tool: ${missing.join(', ')}. ${SEARCH_TOOLS} names the tools there are.`]),
  ].join('\n');
  return answered(
    text,
    {
      tools: found.map(({ name, description, inputSchema }) => ({ name, description: description ?? '', inputSchema })),
      missing,
    },
    found.length === 0,
  );
}

/**
 * Turns a workspace's offer into a loader's: `search_tools`, `load_tools` and `call_tool` in place of every tool, and
 * instructions to search first ahead of the servers' own. Prompts, resources and the rest are the offer's.
 *
 * @param offer - The workspace's offer.
 * @param overrides - Loader settings to use instead of the defaults.
 * @returns The loader's offer.
 */
export function loaderOffer(offer: WorkspaceOffer, overrides: Partial<ToolLoaderSettings> = {}): WorkspaceOffer {
  const settings = { ...TOOL_LOADER_DEFAULTS, ...overrides };
  const tools = loaderTools(settings, overviewOf(offer.listTools(), settings));
  const refused = (name: string, error: z.ZodError): CallToolResult =>
    answered(`${name}: ${z.prettifyError(error)}`, { error: z.prettifyError(error) }, true);
  return {
    ...offer,
    instructions:
      offer.instructions === undefined ? LOADER_INSTRUCTIONS : `${LOADER_INSTRUCTIONS}\n\n${offer.instructions}`,
    listTools: () => tools,
    callTool: async (name, args, signal, onElicit, client) => {
      if (name === SEARCH_TOOLS) {
        const parsed = searchArgs.safeParse(args);
        return parsed.success ? search(offer.listTools(), parsed.data, settings) : refused(name, parsed.error);
      }
      if (name === LOAD_TOOLS) {
        const parsed = loadArgs.safeParse(args);
        return parsed.success ? load(offer.listTools(), parsed.data, settings) : refused(name, parsed.error);
      }
      if (name === CALL_TOOL) {
        const parsed = callArgs.safeParse(args);
        if (parsed.success === false) {
          return refused(name, parsed.error);
        }
        // A bare name one server alone has is that server's tool; any other is passed on, for the offer to refuse.
        const target = toolNamed(offer.listTools(), parsed.data.name)?.name ?? parsed.data.name;
        return offer.callTool(target, parsed.data.arguments ?? {}, signal, onElicit, client);
      }
      return answered(
        `${name} is not a tool here. Call ${SEARCH_TOOLS} to find it, then ${CALL_TOOL} to call it.`,
        { error: 'unknown tool' },
        true,
      );
    },
  };
}
