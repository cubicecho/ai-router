import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

// How a vocabulary (an `as const` object of words) becomes a column's allowed values and its check constraint.

/**
 * A vocabulary's words, as the non-empty tuple Drizzle's `text(name, { enum })` takes.
 *
 * @typeParam Word - The vocabulary's union.
 * @param vocabulary - The `as const` object.
 * @returns Its values, in declaration order.
 * @throws When the vocabulary is empty, which no column can hold.
 */
export function wordsOf<Word extends string>(vocabulary: Readonly<Record<string, Word>>): [Word, ...Word[]] {
  const [first, ...rest] = Object.values(vocabulary);
  if (first === undefined) {
    throw new Error('A vocabulary column needs at least one word.');
  }
  return [first, ...rest];
}

/**
 * The SQL a check constraint holds a column to a vocabulary with.
 *
 * @param column - The column.
 * @param vocabulary - The `as const` object of its words.
 * @returns `column in ('a', 'b', …)`, with the words inlined, as DDL needs them.
 */
export function isWordOf(column: AnyPgColumn, vocabulary: Readonly<Record<string, string>>): SQL {
  // The words are the code's own constants, never input, so inlining them is safe.
  const list = Object.values(vocabulary)
    .map((word) => `'${word}'`)
    .join(', ');
  return sql`${column} in (${sql.raw(list)})`;
}
