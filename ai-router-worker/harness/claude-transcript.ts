/**
 * Reads Claude Code's session transcript, a JSONL file, into run events and chat messages.
 *
 * @remarks
 * The transcript's lines are Claude Code's own and undocumented: their shape is the Agent SDK's messages
 * (`type: 'user' | 'assistant'`, `message.content` blocks, `message.usage`), which is what claude-server read. Anything
 * this reader doesn't recognise is skipped, so a change in the format loses detail in the timeline, never the run: the
 * run's answer also comes from the Stop hook's `last_assistant_message`, which is documented.
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { type RunEventInput, RunEventKind } from '@cubicecho/agent-core';
import type { ChatMessage, RunUsage } from '../../protocol/worker.ts';

/** The name the workspace's MCP door is given in `--mcp-config`. */
export const WORKSPACE_SERVER = 'ai-router';
/** What Claude Code puts before a tool of the workspace: `mcp__ai-router__<name>`. */
const WORKSPACE_TOOL_PREFIX = `mcp__${WORKSPACE_SERVER}__`;
/** What Claude Code puts before any MCP tool: a worker's own server's is `mcp__<server>__<tool>`. */
const MCP_TOOL_PREFIX = 'mcp__';
/** What a local command's lines open with (`/status` typed by someone attached): not part of the conversation. */
const LOCAL_COMMAND = /^<(command-|local-command-)/;

/** An assistant message as it is built up from the transcript's lines. */
type AssistantMessage = Extract<ChatMessage, { role: 'assistant' }>;
type ToolCall = NonNullable<AssistantMessage['tool_calls']>[number];

/** Reads one session's transcript, from where it last stopped. */
export interface TranscriptReader {
  /**
   * Reads the lines written since the last read.
   *
   * @param path - The transcript, as the hooks name it.
   * @returns The events of the new lines.
   */
  read(path: string): RunEventInput[];
  /**
   * Skips the next prompt the transcript shows: the one the worker pasted from the task's conversation, which the app
   * already has.
   */
  skipNextPrompt(): void;
  /**
   * Takes the messages and usage gathered since the last take, for a run's finish.
   *
   * @returns The messages in order, and what they cost, or undefined when no turn reported usage.
   */
  take(): { messages: ChatMessage[]; usage: RunUsage | undefined };
}

/**
 * Reads a field of an object as a string.
 *
 * @param value - The object, or anything.
 * @param field - The field.
 * @returns The field when it is a string, otherwise an empty string.
 */
function stringField(value: unknown, field: string): string {
  if (typeof value !== 'object' || value === null) {
    return '';
  }
  const found: unknown = Reflect.get(value, field);
  return typeof found === 'string' ? found : '';
}

/**
 * Reads a field of an object as a number.
 *
 * @param value - The object.
 * @param field - The field.
 * @returns The field when it is a number, otherwise 0.
 */
function numberField(value: unknown, field: string): number {
  const found: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
  return typeof found === 'number' ? found : 0;
}

/**
 * Reads a message's content blocks.
 *
 * @param content - The message's `content`.
 * @returns Its blocks; one text block for a string.
 */
function blocksOf(content: unknown): object[] {
  if (typeof content === 'string') {
    return [{ type: 'text', text: content }];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  return content.filter((block: unknown): block is object => typeof block === 'object' && block !== null);
}

/**
 * Reads a tool result's content as plain text.
 *
 * @param content - A string, or an array of blocks.
 * @returns The text, with anything that is not text left out.
 */
function textOf(content: unknown): string {
  return blocksOf(content)
    .map((block) => stringField(block, 'text'))
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * The name a tool is known by outside Claude Code, as the `agent-core` harness offers it.
 *
 * @param name - The name Claude Code called it by.
 * @returns A workspace tool's own name, a worker's own server's tool as `<server>__<tool>`, and a built-in tool's
 * name as it is.
 */
export function workspaceToolName(name: string): string {
  if (name.startsWith(WORKSPACE_TOOL_PREFIX)) {
    return name.slice(WORKSPACE_TOOL_PREFIX.length);
  }
  return name.startsWith(MCP_TOOL_PREFIX) ? name.slice(MCP_TOOL_PREFIX.length) : name;
}

/**
 * Makes a reader for one Claude session's transcript.
 *
 * @returns The reader.
 *
 * @remarks
 * A subagent's lines (`isSidechain`) and Claude Code's own notes (`isMeta`) are left out. Claude Code writes one
 * line per content block, with the API message's id on each, so lines that share an id are one turn.
 */
export function createTranscriptReader(): TranscriptReader {
  let offset = 0;
  let partial = '';
  let promptsToSkip = 0;
  const names = new Map<string, string>();
  const usageByMessage = new Map<string, RunUsage>();
  let messages: ChatMessage[] = [];
  let turnId: string | undefined;
  let assistant: AssistantMessage | undefined;

  const closeAssistant = (): void => {
    assistant = undefined;
  };

  const openAssistant = (): AssistantMessage => {
    if (assistant === undefined) {
      assistant = { role: 'assistant', content: '' };
      messages.push(assistant);
    }
    return assistant;
  };

  const assistantLine = (message: object): RunEventInput[] => {
    const id = stringField(message, 'id');
    const events: RunEventInput[] = [];
    if (id === '' || id !== turnId) {
      turnId = id;
      events.push({ kind: RunEventKind.Turn });
    }
    const usage: unknown = Reflect.get(message, 'usage');
    if (id !== '' && typeof usage === 'object' && usage !== null) {
      const cached = numberField(usage, 'cache_read_input_tokens');
      const promptTokens =
        numberField(usage, 'input_tokens') + cached + numberField(usage, 'cache_creation_input_tokens');
      const completionTokens = numberField(usage, 'output_tokens');
      usageByMessage.set(id, {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        cachedTokens: cached,
        cacheReported: true,
      });
    }
    for (const block of blocksOf(Reflect.get(message, 'content'))) {
      const type = stringField(block, 'type');
      if (type === 'text') {
        const text = stringField(block, 'text');
        const open = openAssistant();
        open.content = open.content === '' ? text : `${open.content}\n\n${text}`;
        events.push({ kind: RunEventKind.Output, text });
      } else if (type === 'thinking') {
        events.push({ kind: RunEventKind.Thinking, text: stringField(block, 'thinking') });
      } else if (type === 'tool_use') {
        const callId = stringField(block, 'id');
        const name = workspaceToolName(stringField(block, 'name'));
        const args = JSON.stringify(Reflect.get(block, 'input') ?? {});
        names.set(callId, name);
        const call: ToolCall = { id: callId, type: 'function', function: { name, arguments: args } };
        const open = openAssistant();
        open.tool_calls = [...(open.tool_calls ?? []), call];
        events.push({ kind: RunEventKind.ToolCall, id: callId, name, text: args });
      }
    }
    return events;
  };

  const userLine = (message: object): RunEventInput[] => {
    const events: RunEventInput[] = [];
    const prompt: string[] = [];
    for (const block of blocksOf(Reflect.get(message, 'content'))) {
      const type = stringField(block, 'type');
      if (type === 'tool_result') {
        closeAssistant();
        const id = stringField(block, 'tool_use_id');
        const text = textOf(Reflect.get(block, 'content'));
        messages.push({ role: 'tool', tool_call_id: id, content: text });
        const ok = Reflect.get(block, 'is_error') !== true;
        events.push({ kind: RunEventKind.ToolResult, id, name: names.get(id) ?? '', ok, text });
      } else if (type === 'text') {
        prompt.push(stringField(block, 'text'));
      }
    }
    const text = prompt.join('\n');
    const isPrompt = text !== '' && !LOCAL_COMMAND.test(text);
    if (!isPrompt) {
      return events;
    }
    closeAssistant();
    if (promptsToSkip > 0) {
      promptsToSkip -= 1;
      return events;
    }
    messages.push({ role: 'user', content: text });
    events.push({ kind: RunEventKind.Input, text });
    return events;
  };

  const lineEvents = (line: string): RunEventInput[] => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    if (typeof parsed !== 'object' || parsed === null) {
      return [];
    }
    const isOwnLine = Reflect.get(parsed, 'isSidechain') !== true && Reflect.get(parsed, 'isMeta') !== true;
    if (!isOwnLine) {
      return [];
    }
    const type = stringField(parsed, 'type');
    const message: unknown = Reflect.get(parsed, 'message');
    if (typeof message !== 'object' || message === null) {
      return [];
    }
    if (type === 'assistant') {
      return assistantLine(message);
    }
    if (type === 'user') {
      return userLine(message);
    }
    return [];
  };

  return {
    read: (path) => {
      let size: number;
      try {
        size = statSync(path).size;
      } catch {
        return [];
      }
      if (size <= offset) {
        return [];
      }
      const buffer = Buffer.alloc(size - offset);
      const file = openSync(path, 'r');
      try {
        readSync(file, buffer, 0, buffer.length, offset);
      } finally {
        closeSync(file);
      }
      offset = size;
      const lines = (partial + buffer.toString('utf8')).split('\n');
      // The last piece is a line still being written, or empty after a newline: keep it for the next read.
      partial = lines.pop() ?? '';
      return lines.filter((line) => line.trim() !== '').flatMap(lineEvents);
    },
    skipNextPrompt: () => {
      promptsToSkip += 1;
    },
    take: () => {
      const taken = messages.filter((message) => message.role !== 'assistant' || hasSubstance(message));
      const counted = [...usageByMessage.values()];
      const usage =
        counted.length === 0
          ? undefined
          : counted.reduce((sum, turn) => ({
              promptTokens: sum.promptTokens + turn.promptTokens,
              completionTokens: sum.completionTokens + turn.completionTokens,
              totalTokens: sum.totalTokens + turn.totalTokens,
              cachedTokens: (sum.cachedTokens ?? 0) + (turn.cachedTokens ?? 0),
              cacheReported: true,
            }));
      messages = [];
      usageByMessage.clear();
      closeAssistant();
      return { messages: taken, usage };
    },
  };
}

/**
 * Whether an assistant message says or does anything.
 *
 * @param message - The message.
 * @returns True when it has text or tool calls.
 */
function hasSubstance(message: AssistantMessage): boolean {
  return (message.content !== '' && message.content !== null) || (message.tool_calls?.length ?? 0) > 0;
}
