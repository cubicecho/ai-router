// Who is signed in. The session is the server's cookie: the UI only asks about it, and signs out through the server.
import { isRecord } from './is-record.ts';

/** A signed-in person. */
export interface Person {
  id: string;
  name: string;
  email: string | null;
}

/** What `GET /auth/session` answers. */
export interface SessionAnswer {
  person: Person | null;
  /** The sign-in provider's name, or null when only the trusted network lets people in. */
  providerName: string | null;
}

/** The id of the person `SECURE_LOCAL_NET` lets in, who has no session to end: `LOCAL_PERSON` in `server/auth.ts`. */
export const LOCAL_PERSON_ID = 'local';

/** The query key the session is cached under. */
export const SESSION_QUERY_KEY = ['session'] as const;

/**
 * Whether a value is a person as the server sends one.
 *
 * @param value - The answer's `person`.
 * @returns true when it has an id, a name and an email or null.
 */
function isPerson(value: unknown): value is Person {
  if (!isRecord(value)) {
    return false;
  }
  const { id, name, email } = value;
  return typeof id === 'string' && typeof name === 'string' && (email === null || typeof email === 'string');
}

/**
 * Whether a value is what `GET /auth/session` answers.
 *
 * @param value - The parsed answer.
 * @returns true when it has a person or null, and a provider name or null.
 */
function isSessionAnswer(value: unknown): value is SessionAnswer {
  if (!isRecord(value)) {
    return false;
  }
  const { person, providerName } = value;
  return (person === null || isPerson(person)) && (providerName === null || typeof providerName === 'string');
}

/**
 * Asks the server who is signed in.
 *
 * @returns The answer.
 * @throws {Error} When the server can't be reached, or answers something else.
 */
export async function readSession(): Promise<SessionAnswer> {
  const response = await fetch('/auth/session', { headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`The server answered HTTP ${response.status}.`);
  }
  const body: unknown = await response.json();
  if (!isSessionAnswer(body)) {
    throw new Error("The server's answer is not a session.");
  }
  return body;
}

/**
 * Where the provider's sign-in starts: a full-page navigation, not a fetch.
 *
 * @param next - The path to come back to.
 * @returns The URL.
 */
export function signInUrl(next: string): string {
  return `/auth/login?next=${encodeURIComponent(next)}`;
}

/** Ends the session. */
export async function signOut(): Promise<void> {
  await fetch('/auth/logout', { method: 'POST' });
}
