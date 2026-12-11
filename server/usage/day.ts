import { MS_PER_DAY } from '../consts.ts';

/** The length of `YYYY-MM-DD` at the start of an ISO time. */
const DAY_LENGTH = 10;

/**
 * Names the UTC day a moment falls on.
 *
 * @param moment - The moment.
 * @returns The day as `YYYY-MM-DD`, which sorts in date order.
 */
export function utcDay(moment: Date): string {
  return moment.toISOString().slice(0, DAY_LENGTH);
}

/**
 * Names the first day of a span that ends today.
 *
 * @param today - The moment now.
 * @param days - How many days the span covers, today included.
 * @returns That day as `YYYY-MM-DD`.
 */
export function firstDayOf(today: Date, days: number): string {
  return utcDay(new Date(today.getTime() - (days - 1) * MS_PER_DAY));
}
