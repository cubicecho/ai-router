// The words of a task and its conversation, as stored and served.

/** Where a task is in its life. */
export const TaskStatus = {
  /** Waiting for a worker to claim it. */
  Queued: 'queued',
  /** A worker is running a turn of it. */
  Running: 'running',
  /** The agent asked a person something. A reply queues the next run. */
  NeedsYou: 'needs_you',
  /** The turn ended. A reply queues the next run. */
  Idle: 'idle',
  /** A person or the app closed it. A new message reopens it. */
  Done: 'done',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const;
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus];

/** Who said a message in a task's conversation, in OpenAI chat's words. */
export const MessageRole = {
  System: 'system',
  User: 'user',
  Assistant: 'assistant',
  Tool: 'tool',
} as const;
export type MessageRole = (typeof MessageRole)[keyof typeof MessageRole];
