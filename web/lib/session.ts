// Who is signed in. The session is the server's cookie: the UI only asks about it, and signs out through the server.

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

/** The query key the session is cached under. */
export const SESSION_QUERY_KEY = ['session'] as const;

/**
 * Asks the server who is signed in.
 *
 * @returns The answer.
 * @throws {Error} When the server can't be reached.
 */
export async function readSession(): Promise<SessionAnswer> {
  const response = await fetch('/auth/session', { headers: { accept: 'application/json' } });
  if (response.ok === false) {
    throw new Error(`The server answered HTTP ${response.status}.`);
  }
  return response.json();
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
