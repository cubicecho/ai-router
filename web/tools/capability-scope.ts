import {
  McpCallServerToolDocument,
  McpCallWorkspaceToolDocument,
  McpClearServerActivityDocument,
  McpClearWorkspaceActivityDocument,
  McpGetServerPromptDocument,
  McpGetWorkspacePromptDocument,
  McpReadServerResourceDocument,
  McpReadWorkspaceResourceDocument,
  McpServerActivityDocument,
  McpServerPromptsDocument,
  McpServerResourcesDocument,
  McpServerToolsDocument,
  McpWorkspaceActivityDocument,
  McpWorkspacePromptsDocument,
  McpWorkspaceResourcesDocument,
  McpWorkspaceToolsDocument,
} from '@/__generated__/mcp-router';
import { request } from '@/lib/gql';

// What a server and a workspace both offer (tools, resources, prompts and the calls recorded), asked of either the
// same way. A server is named by its name; a workspace by its slug, and its members' tools come prefixed
// `<server>__`, as its endpoint names them.

/** A server's own tools, by its name. */
export const SCOPE_SERVER = 'server' as const;
/** A workspace's members' tools, by its slug. */
export const SCOPE_WORKSPACE = 'workspace' as const;

/** Whose tools, resources, prompts and calls a section shows. */
export type CapabilityScope =
  | { kind: typeof SCOPE_SERVER; id: string; name: string }
  | { kind: typeof SCOPE_WORKSPACE; id: string; slug: string };

/** The most of each that a section asks for: mcp-router's own ceiling. */
const LIST_LIMIT = 500;
/** How many of the latest calls the activity section shows. */
export const RECENT_CALLS = 100;

/**
 * The query key everything a scope offers sits under, so a change to the server or workspace refreshes it all.
 *
 * @param scope - The server or workspace.
 * @returns Such as `['mcp-router', 'servers', id]`.
 */
export function scopeKey(scope: CapabilityScope): readonly string[] {
  return ['mcp-router', scope.kind === SCOPE_SERVER ? 'servers' : 'workspaces', scope.id];
}

/**
 * Lists a scope's tools, asked of it now.
 *
 * @param scope - The server or workspace.
 * @returns Its tools.
 */
export async function fetchTools(scope: CapabilityScope) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpServerToolsDocument, { name: scope.name, limit: LIST_LIMIT })).serverTools
    : (await request('mcp-router', McpWorkspaceToolsDocument, { slug: scope.slug, limit: LIST_LIMIT })).workspaceTools;
}

/**
 * Lists a scope's resources and resource templates, asked of it now.
 *
 * @param scope - The server or workspace.
 * @returns Both lists.
 */
export async function fetchResources(scope: CapabilityScope) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpServerResourcesDocument, { name: scope.name, limit: LIST_LIMIT })).serverResources
    : (await request('mcp-router', McpWorkspaceResourcesDocument, { slug: scope.slug, limit: LIST_LIMIT }))
        .workspaceResources;
}

/**
 * Lists a scope's prompts, asked of it now.
 *
 * @param scope - The server or workspace.
 * @returns Its prompts.
 */
export async function fetchPrompts(scope: CapabilityScope) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpServerPromptsDocument, { name: scope.name, limit: LIST_LIMIT })).serverPrompts
    : (await request('mcp-router', McpWorkspacePromptsDocument, { slug: scope.slug, limit: LIST_LIMIT }))
        .workspacePrompts;
}

/**
 * Lists the calls recorded for a scope since mcp-router started, newest first.
 *
 * @param scope - The server or workspace.
 * @returns The latest {@link RECENT_CALLS}.
 */
export async function fetchActivity(scope: CapabilityScope) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpServerActivityDocument, { name: scope.name, limit: RECENT_CALLS })).serverActivity
    : (await request('mcp-router', McpWorkspaceActivityDocument, { slug: scope.slug, limit: RECENT_CALLS }))
        .workspaceActivity;
}

/**
 * Calls one of a scope's tools. The call is recorded in its activity.
 *
 * @param scope - The server or workspace.
 * @param tool - The tool's name, as the listing gives it.
 * @param args - Its arguments, a JSON object.
 * @returns What it answered, `isError` when it reported its own failure.
 */
export async function callTool(scope: CapabilityScope, tool: string, args: unknown) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpCallServerToolDocument, { name: scope.name, tool, arguments: args }))
        .callServerTool
    : (await request('mcp-router', McpCallWorkspaceToolDocument, { slug: scope.slug, tool, arguments: args }))
        .callWorkspaceTool;
}

/**
 * Reads one of a scope's resources. The read is recorded in its activity.
 *
 * @param scope - The server or workspace.
 * @param uri - The resource's URI, a listed one's or one filled in from a template.
 * @returns Its contents.
 */
export async function readResource(scope: CapabilityScope, uri: string) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpReadServerResourceDocument, { name: scope.name, uri })).readServerResource
    : (await request('mcp-router', McpReadWorkspaceResourceDocument, { slug: scope.slug, uri })).readWorkspaceResource;
}

/**
 * Renders one of a scope's prompts with its arguments.
 *
 * @param scope - The server or workspace.
 * @param prompt - The prompt's name, as the listing gives it.
 * @param args - Its arguments, a JSON object of strings.
 * @returns The rendered messages.
 */
export async function getPrompt(scope: CapabilityScope, prompt: string, args: unknown) {
  return scope.kind === SCOPE_SERVER
    ? (await request('mcp-router', McpGetServerPromptDocument, { name: scope.name, prompt, arguments: args }))
        .getServerPrompt
    : (await request('mcp-router', McpGetWorkspacePromptDocument, { slug: scope.slug, prompt, arguments: args }))
        .getWorkspacePrompt;
}

/**
 * Empties a scope's activity log.
 *
 * @param scope - The server or workspace.
 */
export async function clearActivity(scope: CapabilityScope): Promise<void> {
  if (scope.kind === SCOPE_SERVER) {
    await request('mcp-router', McpClearServerActivityDocument, { name: scope.name });
    return;
  }
  await request('mcp-router', McpClearWorkspaceActivityDocument, { slug: scope.slug });
}
