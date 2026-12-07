// Where the UI goes after sign-in: only a path on this origin, so a crafted link cannot send a fresh session
// elsewhere. The server keeps the same rule in `server/auth.ts` (`safeNext`); `tests/server/next-path.test.ts` holds
// both to the same cases.

/** An origin no path can name, to resolve a path against. */
const PLACEHOLDER_ORIGIN = 'http://next.invalid';

/**
 * Whether a path, resolved as a browser would, stays on the page's origin.
 *
 * @param path - A path, possibly crafted.
 * @returns True for a path starting `/` that resolves to the same origin.
 */
function staysOnOrigin(path: string): boolean {
  return path.startsWith('/') && URL.parse(path, PLACEHOLDER_ORIGIN)?.origin === PLACEHOLDER_ORIGIN;
}

/**
 * Decodes percent escapes once.
 *
 * @param text - Text that may hold escapes.
 * @returns The decoded text, or null when an escape is malformed.
 */
function decodeOnce(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/**
 * Keeps a sign-in's `next` on this origin.
 *
 * @param next - The search parameter, as given.
 * @returns The path, or undefined when it is missing or would leave this origin.
 *
 * @remarks
 * The path is resolved by URL rules, so `//host`, `/\host` and `/<tab>/host` are refused, and it is checked again
 * decoded once, for whatever decodes it on the way.
 */
export function nextPath(next: unknown): string | undefined {
  if (typeof next !== 'string') {
    return undefined;
  }
  const decoded = decodeOnce(next);
  const isSafe = decoded !== null && staysOnOrigin(next) && staysOnOrigin(decoded);
  return isSafe ? next : undefined;
}
