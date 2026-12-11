import { createHash } from 'node:crypto';

// The key that keeps related requests on one target of a sticky pool.

/** The request header a client sends to keep its requests on one target. */
export const SESSION_HEADER = 'x-session-id';

/** Body fields that name a session or a cache, in the order they are trusted: OpenAI's own names. */
const KEY_FIELDS = ['prompt_cache_key', 'user'] as const;

/** The chat roles whose messages make a conversation's key. */
const ChatRole = { System: 'system', User: 'user' } as const;

/**
 * Reads a body field that holds a key.
 *
 * @param body - The request body.
 * @param field - The field's name.
 * @returns Its value when it is a string that is not empty.
 */
function stringField(body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Reads a chat message's role.
 *
 * @param message - One entry of `messages`.
 * @returns Its role, or undefined when it is no object with a role.
 */
function roleOf(message: unknown): unknown {
  return typeof message === 'object' && message !== null && 'role' in message ? message.role : undefined;
}

/**
 * A hash of the part of a chat that stays the same for its whole conversation: its system messages and its first
 * user message.
 *
 * @param body - The request body.
 * @returns The hash; undefined when the body has no `messages`, or none of them is a system or user message.
 */
function conversationHash(body: Record<string, unknown>): string | undefined {
  const { messages } = body;
  if (!Array.isArray(messages)) {
    return undefined;
  }
  const system = messages.filter((message) => roleOf(message) === ChatRole.System);
  const firstUser = messages.find((message) => roleOf(message) === ChatRole.User);
  const opening = firstUser === undefined ? system : [...system, firstUser];
  if (opening.length === 0) {
    return undefined;
  }
  return createHash('sha256').update(JSON.stringify(opening)).digest('hex');
}

/**
 * Works out a request's affinity key.
 *
 * @param body - The request body.
 * @param sessionHeader - The `X-Session-Id` header, when the client sent one.
 * @returns The first of `X-Session-Id`, `prompt_cache_key` and `user` the client gave, else a hash of its system
 *   messages and first user message; undefined when there is none of these.
 */
export function affinityKey(body: Record<string, unknown>, sessionHeader: string | undefined): string | undefined {
  const hasSession = sessionHeader !== undefined && sessionHeader !== '';
  if (hasSession) {
    return sessionHeader;
  }
  for (const field of KEY_FIELDS) {
    const key = stringField(body, field);
    if (key !== undefined) {
      return key;
    }
  }
  return conversationHash(body);
}
