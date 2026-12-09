import { and, asc, desc, eq, max } from 'drizzle-orm';
import type { ChatMessage } from '../../protocol/worker.ts';
import type { DB, Transaction } from '../db/client.ts';
import { taskMessages } from '../db/tables/task-messages.ts';
import { MessageRole } from './vocabulary.ts';

// A task's conversation: stored one message a row, numbered from 1, and read back in OpenAI chat's shape.

/** A message as `task_messages` holds it: its role, and the rest of the message (content, tool calls, …). */
interface StoredMessage {
  role: MessageRole;
  content: Record<string, unknown>;
}

/** The roles a chat message may have that the table has no word for, and the word it is kept as. */
const ROLE_ALIASES: Readonly<Record<string, MessageRole>> = { developer: MessageRole.System };

/**
 * Splits a chat message into the role and the rest, as the table keeps it.
 *
 * @param message - The message.
 * @returns Its row's role and content.
 */
function toStored(message: ChatMessage): StoredMessage {
  const { role, ...rest } = message as ChatMessage & Record<string, unknown>;
  return { role: ROLE_ALIASES[role] ?? (role as MessageRole), content: rest };
}

/**
 * Builds a chat message back from its row.
 *
 * @param row - The row's role and content.
 * @returns The message.
 */
export function toChatMessage(row: { role: string; content: unknown }): ChatMessage {
  const rest = typeof row.content === 'object' && row.content !== null ? row.content : { content: row.content };
  return { ...rest, role: row.role } as ChatMessage;
}

/**
 * The text of a message's content: a string as it is, and the text parts of a list joined.
 *
 * @param content - A chat message's `content`.
 * @returns The text, empty when there is none.
 */
export function textOf(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .flatMap((part: unknown) =>
      typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string' ? [part.text] : [],
    )
    .join('\n');
}

/**
 * The seq of a task's last message.
 *
 * @param db - The database or a transaction.
 * @param taskId - The task.
 * @returns It, or 0 when the conversation is empty.
 */
export async function lastSeq(db: DB | Transaction, taskId: string): Promise<number> {
  const [last] = await db
    .select({ seq: max(taskMessages.seq) })
    .from(taskMessages)
    .where(eq(taskMessages.taskId, taskId));
  return last?.seq ?? 0;
}

/**
 * Appends messages to a task's conversation, numbering them after the last. The caller holds the task's row lock, so
 * two appends never take one number.
 *
 * @param tx - The transaction that locked the task.
 * @param taskId - The task.
 * @param messages - The messages, in order.
 * @param runId - The run whose finish stored them, or null for a prompt.
 */
export async function appendMessages(
  tx: Transaction,
  taskId: string,
  messages: readonly ChatMessage[],
  runId: string | null,
): Promise<void> {
  if (messages.length === 0) {
    return;
  }
  const after = await lastSeq(tx, taskId);
  await tx
    .insert(taskMessages)
    .values(messages.map((message, index) => ({ taskId, runId, seq: after + index + 1, ...toStored(message) })));
}

/**
 * Reads a task's conversation.
 *
 * @param db - The database or a transaction.
 * @param taskId - The task.
 * @returns Its messages, in order, in OpenAI chat's shape.
 */
export async function readConversation(db: DB | Transaction, taskId: string): Promise<ChatMessage[]> {
  const rows = await db
    .select({ role: taskMessages.role, content: taskMessages.content })
    .from(taskMessages)
    .where(eq(taskMessages.taskId, taskId))
    .orderBy(asc(taskMessages.seq));
  return rows.map(toChatMessage);
}

/**
 * The text of a task's last assistant message: its answer, or the question it asked.
 *
 * @param db - The database.
 * @param taskId - The task.
 * @returns The text, or null when the agent has said nothing yet.
 */
export async function lastAnswer(db: DB, taskId: string): Promise<string | null> {
  const [row] = await db
    .select({ role: taskMessages.role, content: taskMessages.content })
    .from(taskMessages)
    .where(and(eq(taskMessages.taskId, taskId), eq(taskMessages.role, MessageRole.Assistant)))
    .orderBy(desc(taskMessages.seq))
    .limit(1);
  return row === undefined ? null : textOf(toChatMessage(row).content);
}
