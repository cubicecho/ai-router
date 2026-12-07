/**
 * Capitalises the first letter, for a word an upstream wrote in lower case.
 *
 * @param text - Such as "turn 2".
 * @returns Such as "Turn 2".
 */
export function sentenceOf(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}

/**
 * Reads a text an upstream may leave empty, such as a description, for a prop that draws nothing when left out.
 *
 * @param text - The stored text: an empty string and null both mean none.
 * @returns The text, or undefined when there is none.
 */
export function shownText(text: string | null | undefined): string | undefined {
  return text === '' || text === null ? undefined : text;
}
