import { PoolsAffinityEnum, PoolsStrategyEnum } from '@/__generated__/graphql';
import type { SelectOption } from '@/components/app-form';

// What a pool's words are told as on the page.

/** Each strategy, as the select lists it and a row says it. */
export const STRATEGY_OPTIONS: SelectOption[] = [
  { value: PoolsStrategyEnum.LeastBusy, label: 'Least busy', hint: 'The target with the fewest requests in flight.' },
  { value: PoolsStrategyEnum.RoundRobin, label: 'Round robin', hint: 'Each target in turn, in order.' },
  { value: PoolsStrategyEnum.Random, label: 'Random', hint: 'Any target, at random.' },
];

/** Each affinity, as the select lists it and a row says it. */
export const AFFINITY_OPTIONS: SelectOption[] = [
  {
    value: PoolsAffinityEnum.Sticky,
    label: 'Sticky',
    hint: 'A session or a conversation stays on one target, so its provider can reuse its cache.',
  },
  { value: PoolsAffinityEnum.None, label: 'None', hint: 'Every request is placed by the strategy.' },
];

/**
 * What a word is told as.
 *
 * @param options - The word's options.
 * @param value - The word.
 * @returns Its label, or the word itself when no option has it.
 */
export function labelOf(options: readonly SelectOption[], value: string): string {
  const label = options.find((option) => option.value === value)?.label;
  return typeof label === 'string' ? label : value;
}

/** What a pool's name may be: as a provider's, with no slash. */
export const POOL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** What the name field says about it. */
export const POOL_NAME_HINT =
  'Letters, digits, dashes and underscores, starting with a letter or digit, and no provider’s name.';

/**
 * Checks a name typed for a pool.
 *
 * @param value - The text typed.
 * @param providerNames - The providers' names, which a pool may not take.
 * @returns What is wrong with it, or undefined.
 */
export function poolNameError(value: string, providerNames: readonly string[]): string | undefined {
  const name = value.trim();
  if (!POOL_NAME_PATTERN.test(name)) {
    return POOL_NAME_HINT;
  }
  return providerNames.includes(name) ? `A provider is named ${name}.` : undefined;
}
