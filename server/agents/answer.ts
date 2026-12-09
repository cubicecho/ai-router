import { progressChunk, type RunEvent } from '@cubicecho/agent-core';
import type { RunUsage } from '../../protocol/worker.ts';

// What `/agents` answers a chat call with, in OpenAI's shapes: a chat completion, or a stream whose chunks carry each
// run event (agent-core's progress chunk) and then the answer.

/** Milliseconds in a second, for `created`. */
const MS_PER_SECOND = 1000;
/** The line that ends an OpenAI stream. */
export const STREAM_DONE = 'data: [DONE]\n\n';
/** The object a streamed chunk is. */
const CHUNK_OBJECT = 'chat.completion.chunk';

/** What every chunk of one answer shares. */
export interface AnswerHead {
  id: string;
  created: number;
  model: string;
}

/** OpenAI's usage, in its words. */
interface OpenAiUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/**
 * The head of an answer.
 *
 * @param runId - The run that answers it, or the task while no run has.
 * @param model - The agent the call named.
 * @returns The head.
 */
export function answerHead(runId: string, model: string): AnswerHead {
  return { id: `chatcmpl-${runId}`, created: Math.floor(Date.now() / MS_PER_SECOND), model };
}

/**
 * A run's usage in OpenAI's words.
 *
 * @param usage - What its finish reported, or null.
 * @returns The usage, zeros where it said nothing.
 */
function openAiUsage(usage: RunUsage | null | undefined): OpenAiUsage {
  return {
    prompt_tokens: usage?.promptTokens ?? 0,
    completion_tokens: usage?.completionTokens ?? 0,
    total_tokens: usage?.totalTokens ?? 0,
  };
}

/**
 * One line of a stream.
 *
 * @param value - What it carries.
 * @returns The `data:` line, with its blank line.
 */
export function streamLine(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}

/**
 * A run event as a stream line: agent-core's progress chunk.
 *
 * @param event - The event.
 * @param head - The answer's head.
 * @returns The line.
 */
export function eventLine(event: RunEvent, head: AnswerHead): string {
  return streamLine(progressChunk(event, head));
}

/**
 * The end of a stream that answered: the answer, the usage, the stop, and `[DONE]`.
 *
 * @param head - The answer's head.
 * @param content - The answer.
 * @param usage - The run's usage.
 * @returns The lines.
 */
export function answerLines(head: AnswerHead, content: string, usage: RunUsage | null | undefined): string {
  const chunk = { ...head, object: CHUNK_OBJECT };
  return [
    streamLine({ ...chunk, choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] }),
    streamLine({ ...chunk, choices: [], usage: openAiUsage(usage) }),
    streamLine({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
    STREAM_DONE,
  ].join('');
}

/**
 * The answer that is not streamed.
 *
 * @param head - The answer's head.
 * @param content - The answer.
 * @param usage - The run's usage.
 * @returns OpenAI's chat completion.
 */
export function chatCompletion(head: AnswerHead, content: string, usage: RunUsage | null | undefined): object {
  return {
    ...head,
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: openAiUsage(usage),
  };
}
