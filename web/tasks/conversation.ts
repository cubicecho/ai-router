import { isRecord } from '@/lib/is-record';

// A task's page reads as one story: the prompts a person (or an app) sent, and between them each run, drawn from its
// events. A run's finish also stores the messages it added (its answer, its tool calls, the steering it took), each
// linked to the run, so those are not drawn again beside the run: its events already say them.

/** A message of the task's conversation, as `task_messages` serves it. */
export interface ConversationMessage {
  id: string;
  seq: number;
  /** The run whose finish stored it; null for a prompt. */
  runId: string | null;
  role: string;
  /** The rest of the OpenAI chat message: `content`, `tool_calls`, `tool_call_id`… */
  content: unknown;
  /** ISO timestamp. */
  createdAt: string;
}

/** A run, as far as placing it reads it. */
export interface PlacedRun {
  id: string;
  /** The seq of the last message it was handed when claimed: every prompt up to it came before the run. */
  handedSeq: number;
}

/** What kind of part of the story an item is. */
export const StoryItemType = {
  Message: 'message',
  Run: 'run',
} as const;

/** One part of the story, in order. */
export type StoryItem<R extends PlacedRun> =
  | { type: typeof StoryItemType.Message; key: string; message: ConversationMessage }
  | {
      type: typeof StoryItemType.Run;
      key: string;
      run: R;
      /** The messages its finish stored, oldest first: drawn only when the run kept no events to draw instead. */
      added: ConversationMessage[];
    };

/**
 * Lays a task's messages and runs out in the order they happened. A message linked to one of the runs goes with it;
 * any other is a prompt, drawn before the first run that was handed it, or after every run when none was yet.
 *
 * @typeParam R - The run's shape.
 * @param messages - The conversation, or the part of it read, in any order.
 * @param runs - The runs read, oldest first.
 * @returns The items, oldest first: each prompt, and each run with the messages it added.
 */
export function storyOf<R extends PlacedRun>(
  messages: readonly ConversationMessage[],
  runs: readonly R[],
): StoryItem<R>[] {
  const loaded = new Set(runs.map((run) => run.id));
  const added = new Map<string, ConversationMessage[]>();
  const waiting: ConversationMessage[] = [];
  for (const message of [...messages].sort((a, b) => a.seq - b.seq)) {
    const owner = message.runId !== null && loaded.has(message.runId) ? message.runId : null;
    if (owner === null) {
      waiting.push(message);
    } else {
      added.set(owner, [...(added.get(owner) ?? []), message]);
    }
  }
  const story: StoryItem<R>[] = [];
  const drawPrompt = (message: ConversationMessage): void => {
    story.push({ type: StoryItemType.Message, key: `message:${message.id}`, message });
  };
  for (const run of runs) {
    let prompt = waiting[0];
    while (prompt !== undefined && prompt.seq <= run.handedSeq) {
      drawPrompt(prompt);
      waiting.shift();
      prompt = waiting[0];
    }
    story.push({ type: StoryItemType.Run, key: `run:${run.id}`, run, added: added.get(run.id) ?? [] });
  }
  waiting.forEach(drawPrompt);
  return story;
}

/**
 * The text of a stored message: its `content` as a string, or the text parts of a list of them joined.
 *
 * @param content - The message's stored content (the chat message less its role).
 * @returns The text, empty when it has none.
 */
export function messageText(content: unknown): string {
  const body = isRecord(content) ? content.content : content;
  if (typeof body === 'string') {
    return body;
  }
  if (!Array.isArray(body)) {
    return '';
  }
  return body
    .flatMap((part: unknown) => (isRecord(part) && typeof part.text === 'string' ? [part.text] : []))
    .join('\n');
}

/**
 * The question a task waiting on a person asked: its last assistant message.
 *
 * @param messages - The conversation, in any order.
 * @returns The text, or null when the agent has said nothing.
 */
export function lastQuestion(messages: readonly ConversationMessage[]): string | null {
  const last = [...messages]
    .sort((a, b) => b.seq - a.seq)
    .find((message) => message.role === 'assistant' && messageText(message.content) !== '');
  return last === undefined ? null : messageText(last.content);
}

/** A steering message sent to a running task, drawn until the run says it took it. */
export interface PendingSteer {
  /** Local to the page. */
  key: number;
  text: string;
}

/**
 * Drops the steers a run has taken. A run's `input` event says what it was handed; the steer with the same text goes,
 * or else the oldest, since a harness may trim what it was given.
 *
 * @param pending - The steers still drawn, oldest first.
 * @param inputs - The texts of the `input` events that arrived since.
 * @returns The steers still waiting.
 */
export function settleSteers(pending: readonly PendingSteer[], inputs: readonly string[]): PendingSteer[] {
  const left = [...pending];
  for (const input of inputs) {
    const same = left.findIndex((steer) => steer.text.trim() === input.trim());
    left.splice(same === -1 ? 0 : same, 1);
  }
  return left;
}
