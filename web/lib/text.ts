/**
 * Capitalises the first letter, for a word an upstream wrote in lower case.
 *
 * @param text - Such as "turn 2".
 * @returns Such as "Turn 2".
 */
export function sentenceOf(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}
