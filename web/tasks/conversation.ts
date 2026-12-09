import { isRecord } from '@/lib/is-record';

// A task's page reads as one story: the messages a person (or an app) sent, and between them each run, drawn from its
// events. A run's finish also stores the messages it added (its answer, its tool calls, the steering it took), so
// those are not drawn again beside the run: its events already say them.

/** A message of the task's conversation, as `task_messages` serves it. */
export interface ConversationMessage {
  id: string;
  seq: number;
  role: string;
  /** The rest of the OpenAI chat message: `content`, `tool_calls`, `tool_call_id`… */
  content: unknown;
  /** ISO timestamp. */
  createdAt: string;
}

/** A run, as far as placing it reads it. */
export interface PlacedRun {
  id: string;
  /** ISO timestamp. */
  startedAt: string;
  /** ISO timestamp; null while it runs, or until a stopped run's worker reports its end. */
  endedAt: string | null;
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
 * Whether a run's finish stored a message. The finish writes its messages and the run's end in one transaction, so
 * they are stamped between the run's start and its end; a message sent while the task waited is later than the end,
 * and one that queued the run is earlier than the start.
 *
 * @param message - The message.
 * @param run - The run.
 * @returns true when the message is the run's own.
 */
function isAddedBy(message: ConversationMessage, run: PlacedRun): boolean {
  if (run.endedAt === null) {
    return false;
  }
  const at = Date.parse(message.createdAt);
  return at >= Date.parse(run.startedAt) && at <= Date.parse(run.endedAt);
}

/**
 * Lays a task's messages and runs out in the order they happened.
 *
 * @typeParam R - The run's shape.
 * @param messages - The conversation, in any order.
 * @param runs - The runs, in any order.
 * @returns The items, oldest first: each message no run added, and each run with the messages it added.
 */
export function storyOf<R extends PlacedRun>(
  messages: readonly ConversationMessage[],
  runs: readonly R[],
): StoryItem<R>[] {
  const ordered = [...messages].sort((a, b) => a.seq - b.seq);
  const placed: { at: number; order: number; item: StoryItem<R> }[] = [];
  const added = new Map<string, ConversationMessage[]>();
  for (const message of ordered) {
    const owner = runs.find((run) => isAddedBy(message, run));
    if (owner === undefined) {
      placed.push({
        at: Date.parse(message.createdAt),
        order: 0,
        item: { type: StoryItemType.Message, key: `message:${message.id}`, message },
      });
    } else {
      added.set(owner.id, [...(added.get(owner.id) ?? []), message]);
    }
  }
  for (const run of runs) {
    placed.push({
      at: Date.parse(run.startedAt),
      // A message and a run stamped in the same moment: the message queued the run.
      order: 1,
      item: { type: StoryItemType.Run, key: `run:${run.id}`, run, added: added.get(run.id) ?? [] },
    });
  }
  return placed.sort((a, b) => a.at - b.at || a.order - b.order).map(({ item }) => item);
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
