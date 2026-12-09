/**
 * What a harness that keeps its own session types into it: the task's newest message, or the whole conversation when
 * there is no session to resume.
 */
import type { Assignment, ChatMessage } from '../../protocol/worker.ts';

/**
 * Reads a chat message's content as text.
 *
 * @param message - The message.
 * @returns Its text parts, joined.
 */
export function contentText(message: ChatMessage): string {
  const { content } = message;
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part: unknown) => (typeof part === 'object' && part !== null && 'text' in part ? String(part.text) : ''))
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * What to send a session for an assignment.
 *
 * @param assignment - The run.
 * @returns The newest user message; a whole conversation that has no session yet is replayed, labelled.
 */
export function promptOf(assignment: Assignment): string {
  const { messages, harnessSession } = assignment;
  const spoken = messages.filter((message) => message.role === 'user' || message.role === 'assistant');
  const isReplay = harnessSession === null && spoken.length > 1;
  if (!isReplay) {
    const newest = messages.findLast((message) => message.role === 'user');
    return newest === undefined ? '' : contentText(newest);
  }
  const lines = spoken
    .map((message) => ({ speaker: message.role === 'user' ? 'User' : 'You', text: contentText(message) }))
    .filter(({ text }) => text !== '')
    .map(({ speaker, text }) => `${speaker}: ${text}`);
  return `The conversation so far:\n\n${lines.join('\n\n')}`;
}
