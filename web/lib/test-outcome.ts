import { formatCount } from './format.ts';

/** What a test of a provider or a server is told as, in a toast. */
export interface TestOutcome {
  message: string;
  tone: 'positive' | 'negative';
}

/** What a test answered, as far as its toast needs it. */
export interface TestAnswer {
  ok: boolean;
  /** Why it failed; null when it answered. */
  error: string | null;
}

/**
 * Words a test's answer for a toast: "ollama connected — 12 models", or why it did not.
 *
 * @param name - The provider's or server's name.
 * @param answer - What the test answered.
 * @param count - How many things it found: models or tools.
 * @param noun - What they are, singular: `model`, `tool`.
 * @returns The message and its tone.
 */
export function testOutcome(name: string, answer: TestAnswer, count: number, noun: string): TestOutcome {
  if (answer.ok) {
    return { message: `${name} connected — ${formatCount(count, noun)}`, tone: 'positive' };
  }
  return { message: `${name} did not connect: ${answer.error ?? 'no reason given'}`, tone: 'negative' };
}
