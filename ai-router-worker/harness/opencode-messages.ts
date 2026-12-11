/**
 * What opencode says, in the app's words: its session events as run events, its session messages as OpenAI chat
 * messages, its step tokens as usage, and a task's `opencode.jsonc`.
 *
 * @remarks
 * The shapes are opencode 2.4's HTTP API (`/openapi.json` on a running `opencode serve`). Anything this module
 * doesn't recognise is skipped, so a change in them loses detail, never the run.
 */
import { type RunEventInput, RunEventKind } from '@cubicecho/agent-core';
import type { McpServerConfig } from '@cubicecho/agent-mcp-pool/servers';
import type { Assignment, ChatMessage, RunUsage } from '../../protocol/worker.ts';
import type { OpenCodeEvent } from './opencode-server.ts';
import { PROVIDER_ID, RUN_AGENT, WORKSPACE_SERVER } from './opencode-server.ts';

type AssistantMessage = Extract<ChatMessage, { role: 'assistant' }>;
type ToolCall = NonNullable<AssistantMessage['tool_calls']>[number];

/** What opencode puts before a tool of the workspace: `workspace_<name>`. */
const WORKSPACE_TOOL_PREFIX = `${WORKSPACE_SERVER}_`;
/** The states a tool part is over in. */
const DONE_TOOL_STATES: ReadonlySet<string> = new Set(['completed', 'error']);
/** The form kind opencode's question tool makes. */
export const QUESTION_FORM = 'question';

/**
 * Reads a field of an object.
 *
 * @param value - The object, or anything.
 * @param key - The field.
 * @returns The field, or undefined.
 */
export function fieldOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/**
 * Reads a field of an object as a string.
 *
 * @param value - The object, or anything.
 * @param key - The field.
 * @returns The field when it is a string, otherwise an empty string.
 */
export function stringOf(value: unknown, key: string): string {
  const found = fieldOf(value, key);
  return typeof found === 'string' ? found : '';
}

/**
 * Reads a field of an object as a list.
 *
 * @param value - The object, or anything.
 * @param key - The field.
 * @returns The field when it is an array, otherwise an empty one.
 */
export function listOf(value: unknown, key: string): unknown[] {
  const found = fieldOf(value, key);
  return Array.isArray(found) ? found : [];
}

/**
 * Reads a field of an object as a number.
 *
 * @param value - The object, or anything.
 * @param key - The field.
 * @returns The field when it is a number, otherwise 0.
 */
function numberOf(value: unknown, key: string): number {
  const found = fieldOf(value, key);
  return typeof found === 'number' ? found : 0;
}

/**
 * The name the workspace knows a tool by.
 *
 * @param name - The name opencode called it by.
 * @returns A workspace tool's own name; a built-in tool's name as it is.
 */
export function workspaceToolName(name: string): string {
  return name.startsWith(WORKSPACE_TOOL_PREFIX) ? name.slice(WORKSPACE_TOOL_PREFIX.length) : name;
}

/**
 * The text of a tool's content, as opencode gives it.
 *
 * @param content - Its parts: `{ type: 'text', text }` and files.
 * @returns The text parts, joined.
 */
function toolText(content: unknown[]): string {
  return content
    .map((part) => stringOf(part, 'text'))
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * One of the worker's own servers as opencode's config takes it. opencode starts a command server itself, with its
 * own environment under the server's `env`.
 *
 * @param server - The server, as the worker read it.
 * @returns Its entry.
 */
function openCodeServerOf(server: McpServerConfig): object {
  if (server.transport === 'http') {
    return { type: 'remote', url: server.url, headers: server.headers ?? {}, codemode: false };
  }
  return {
    type: 'local',
    command: [server.command, ...(server.args ?? [])],
    environment: server.env ?? {},
    ...(server.cwd == null ? {} : { cwd: server.cwd }),
    codemode: false,
  };
}

/**
 * A task's `opencode.jsonc`: the router's `/v1` as a provider with the runner's model, the workspace's MCP door and
 * the worker's own servers, and the run agent with the run's system prompt (no `system` when it has none; the system
 * plugin then sends none).
 *
 * @param assignment - The run.
 * @param localServers - The worker's own servers.
 * @returns The config.
 */
export function taskConfig(
  assignment: Pick<Assignment, 'model' | 'modelsUrl' | 'mcpUrl' | 'systemPrompt'>,
  localServers: readonly McpServerConfig[],
): object {
  const local = localServers.map((server) => [server.id, openCodeServerOf(server)]);
  const system = assignment.systemPrompt ?? '';
  return {
    default_agent: RUN_AGENT,
    agents: { [RUN_AGENT]: { mode: 'primary', ...(system === '' ? {} : { system }) } },
    providers: {
      [PROVIDER_ID]: {
        name: 'ai-router',
        package: '@ai-sdk/openai-compatible',
        settings: { baseURL: assignment.modelsUrl },
        models: { [assignment.model]: { name: assignment.model } },
      },
    },
    mcp: {
      servers: {
        [WORKSPACE_SERVER]: { type: 'remote', url: assignment.mcpUrl, codemode: false },
        ...Object.fromEntries(local),
      },
    },
  };
}

/**
 * Turns the messages a run added to a session into OpenAI chat messages.
 *
 * @param messages - The session's messages, oldest first.
 * @param skipped - The ids of user messages the app already has: the run's own prompt.
 * @returns The chat messages: steering as `user`, each assistant message with its tool calls, then a `tool` message
 * for each call that is over. A call still running (a question waiting for its answer) is left out.
 */
export function chatMessagesOf(messages: readonly unknown[], skipped: ReadonlySet<string>): ChatMessage[] {
  const chat: ChatMessage[] = [];
  for (const message of messages) {
    const type = stringOf(message, 'type');
    if (type === 'user') {
      const text = stringOf(message, 'text');
      if (!skipped.has(stringOf(message, 'id')) && text !== '') {
        chat.push({ role: 'user', content: text });
      }
      continue;
    }
    if (type !== 'assistant') {
      continue;
    }
    const parts = listOf(message, 'content');
    const text = parts
      .filter((part) => stringOf(part, 'type') === 'text')
      .map((part) => stringOf(part, 'text'))
      .filter((said) => said !== '')
      .join('\n\n');
    const tools = parts.filter(
      (part) => stringOf(part, 'type') === 'tool' && DONE_TOOL_STATES.has(stringOf(fieldOf(part, 'state'), 'status')),
    );
    if (text === '' && tools.length === 0) {
      continue;
    }
    const calls: ToolCall[] = tools.map((part) => ({
      id: stringOf(part, 'id'),
      type: 'function',
      function: {
        name: workspaceToolName(stringOf(part, 'name')),
        arguments: JSON.stringify(fieldOf(fieldOf(part, 'state'), 'input') ?? {}),
      },
    }));
    chat.push({
      role: 'assistant',
      content: text === '' ? null : text,
      ...(calls.length === 0 ? {} : { tool_calls: calls }),
    });
    for (const part of tools) {
      const state = fieldOf(part, 'state');
      const said = toolText(listOf(state, 'content'));
      chat.push({
        role: 'tool',
        tool_call_id: stringOf(part, 'id'),
        content: said === '' ? stringOf(fieldOf(state, 'error'), 'message') : said,
      });
    }
  }
  return chat;
}

/**
 * Adds a step's tokens to a run's usage.
 *
 * @param usage - The run's usage so far, or undefined before its first step.
 * @param tokens - The step's `tokens`: `input`, `output`, `reasoning`, `cache.read`, `cache.write`.
 * @returns The usage with the step added.
 */
export function addTokens(usage: RunUsage | undefined, tokens: unknown): RunUsage {
  const cache = fieldOf(tokens, 'cache');
  const cached = numberOf(cache, 'read');
  const promptTokens = numberOf(tokens, 'input') + cached + numberOf(cache, 'write');
  const completionTokens = numberOf(tokens, 'output') + numberOf(tokens, 'reasoning');
  const before = usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 };
  return {
    promptTokens: before.promptTokens + promptTokens,
    completionTokens: before.completionTokens + completionTokens,
    totalTokens: before.totalTokens + promptTokens + completionTokens,
    cachedTokens: (before.cachedTokens ?? 0) + cached,
    cacheReported: true,
  };
}

/**
 * What a form asks, for the run's last message.
 *
 * @param form - The form: `title` and `fields`, each with a `title` and a `description`.
 * @returns Each field's description (else its title), one per line, or the form's title when it has none.
 */
export function formQuestion(form: unknown): string {
  const asked = listOf(form, 'fields')
    .map((field) => stringOf(field, 'description') || stringOf(field, 'title'))
    .filter((text) => text !== '');
  return asked.length === 0 ? stringOf(form, 'title') : asked.join('\n');
}

/**
 * Maps one session event to the run's events.
 *
 * @param event - The event.
 * @param names - The tool names of the run's calls by call id, filled in as calls start.
 * @returns The run events it makes, often none.
 */
export function runEventsOf(event: OpenCodeEvent, names: Map<string, string>): RunEventInput[] {
  const { data } = event;
  const id = stringOf(data, 'id');
  switch (event.type) {
    case 'session.step.started':
      return [{ kind: RunEventKind.Turn }];
    case 'session.text.ended': {
      const text = stringOf(data, 'text');
      return text === '' ? [] : [{ kind: RunEventKind.Output, text }];
    }
    case 'session.reasoning.ended': {
      const text = stringOf(data, 'text');
      return text === '' ? [] : [{ kind: RunEventKind.Thinking, text }];
    }
    case 'session.tool.input.started':
      names.set(id, workspaceToolName(stringOf(data, 'name')));
      return [];
    case 'session.tool.called':
      return [{ kind: RunEventKind.ToolCall, id, name: names.get(id) ?? '', text: JSON.stringify(data.input ?? {}) }];
    case 'session.tool.success':
      return [
        {
          kind: RunEventKind.ToolResult,
          id,
          name: names.get(id) ?? '',
          ok: true,
          text: toolText(listOf(data, 'content')),
        },
      ];
    case 'session.tool.failed': {
      const said = toolText(listOf(data, 'content'));
      const text = said === '' ? stringOf(data.error, 'message') : said;
      return [{ kind: RunEventKind.ToolResult, id, name: names.get(id) ?? '', ok: false, text }];
    }
    case 'session.retry.scheduled':
      return [{ kind: RunEventKind.Notice, text: 'opencode is retrying the model call' }];
    default:
      return [];
  }
}
