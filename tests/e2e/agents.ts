import { progressEvent, type RunEvent } from '@cubicecho/agent-core';
import { RUN_ID_HEADER, TASK_ID_HEADER } from '../../server/agents/chat.ts';
import { AGENTS_PATH } from '../../server/agents/doors.ts';
import { DONE, readStream } from '../agents/stream.ts';

// Driving tasks as an app does: through /agents.

/** What an agent answered. */
export interface Answered {
  status: number;
  taskId: string;
  runId: string;
  /** The answer's text, or the error's message. */
  content: string;
  /** The run events a streamed answer carried, in order; empty for a plain one. */
  events: RunEvent[];
}

/** A chat message, as a test sends one. */
type Message = { role: string; content: string };

/**
 * Asks an agent and waits for its answer.
 *
 * @param base - The app's address.
 * @param agent - The agent: `<workspace>` or `<workspace>/<runner>`.
 * @param messages - The conversation, or one user message's text.
 * @param [options] - The task it continues, and whether to stream.
 * @returns The answer.
 */
export async function askAgent(
  base: string,
  agent: string,
  messages: string | readonly Message[],
  options: { taskId?: string; stream?: boolean } = {},
): Promise<Answered> {
  const stream = options.stream ?? false;
  const response = await fetch(`${base}${AGENTS_PATH}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options.taskId === undefined ? {} : { [TASK_ID_HEADER]: options.taskId }),
    },
    body: JSON.stringify({
      model: agent,
      stream,
      messages: typeof messages === 'string' ? [{ role: 'user', content: messages }] : messages,
    }),
  });
  const taskId = response.headers.get(TASK_ID_HEADER) ?? '';
  const runId = response.headers.get(RUN_ID_HEADER) ?? '';
  if (!stream) {
    const body = (await response.json()) as {
      choices?: { message: { content: string } }[];
      error?: { message: string };
    };
    const content = body.choices?.[0]?.message.content ?? body.error?.message ?? '';
    return { status: response.status, taskId, runId, content, events: [] };
  }
  const read = readStream(response);
  await read.ended;
  const events = read.lines.flatMap((line) => {
    const event = progressEvent(line);
    return event === undefined ? [] : [event];
  });
  const content = read.lines
    .filter((line) => line !== DONE)
    .map((line) => (line as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content ?? '')
    .join('');
  return { status: response.status, taskId, runId, content, events };
}
