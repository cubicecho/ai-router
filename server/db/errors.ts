// Reads which constraint a failed write broke, whichever driver threw it.

/** Postgres's codes for the violations a person can fix by changing what they sent. */
const FIXABLE_VIOLATIONS = new Set([
  /** unique_violation */
  '23505',
  /** check_violation */
  '23514',
]);

/** The parts of a driver error this reads. PGlite names the constraint one way, and postgres-js the other. */
interface PgErrorFields {
  code?: unknown;
  constraint?: unknown;
  constraint_name?: unknown;
}

/**
 * Finds the Postgres error under whatever wrapped it.
 *
 * @param error - What a query threw. Drizzle puts the driver's error on `cause`, and GraphQL on `originalError`.
 * @returns The driver error's fields, or null when there is none.
 */
function pgErrorOf(error: unknown): PgErrorFields | null {
  for (let current: unknown = error; typeof current === 'object' && current !== null; ) {
    if ('constraint' in current || 'constraint_name' in current) {
      return current;
    }
    current = 'cause' in current ? current.cause : 'originalError' in current ? current.originalError : null;
  }
  return null;
}

/**
 * Reads which unique index or check constraint a write broke.
 *
 * @param error - What the write threw.
 * @returns The constraint's name, or null for any other error.
 */
export function violatedConstraint(error: unknown): string | null {
  const pgError = pgErrorOf(error);
  const name = pgError?.constraint ?? pgError?.constraint_name;
  const isFixable = typeof pgError?.code === 'string' && FIXABLE_VIOLATIONS.has(pgError.code);
  return isFixable && typeof name === 'string' ? name : null;
}
