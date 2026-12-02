import { type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

/**
 * Appends to a jsonb list in place.
 *
 * @param column - The jsonb column, which holds a list.
 * @param items - What to add, in order.
 * @returns The expression to set the column to.
 *
 * @remarks
 * The JSON goes as text and is cast in Postgres. postgres-js encodes a parameter that is jsonb itself, so a string
 * would be stored as a string.
 */
export function appendJson(column: PgColumn, items: readonly unknown[]): SQL {
  return sql`${column} || ${JSON.stringify(items)}::text::jsonb`;
}
