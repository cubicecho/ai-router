import { type PoolFieldsFragment, PoolsAffinityEnum, PoolsStrategyEnum } from '@/__generated__/llm-router';
import { formatCount, joinStats } from '@/lib/format';

/** How a pool picks a target, as people read it. */
export const STRATEGIES: { value: PoolsStrategyEnum; label: string }[] = [
  { value: PoolsStrategyEnum.LeastBusy, label: 'Least busy' },
  { value: PoolsStrategyEnum.RoundRobin, label: 'In turn' },
  { value: PoolsStrategyEnum.Random, label: 'At random' },
];

/** Whether a pool keeps a conversation on one target, as people read it. */
export const AFFINITIES: { value: PoolsAffinityEnum; label: string }[] = [
  { value: PoolsAffinityEnum.Sticky, label: 'Keep a conversation on one target' },
  { value: PoolsAffinityEnum.None, label: 'Place every call on its own' },
];

/**
 * Says how a pool picks a target.
 *
 * @param strategy - The pool's strategy.
 * @returns Its label, or the raw value for one this UI doesn't know.
 */
export function strategyLabel(strategy: string): string {
  return STRATEGIES.find((choice) => choice.value === strategy)?.label ?? strategy;
}

/**
 * Says whether a pool keeps a conversation on one target.
 *
 * @param affinity - The pool's affinity.
 * @returns Its label, or the raw value for one this UI doesn't know.
 */
export function affinityLabel(affinity: string): string {
  return AFFINITIES.find((choice) => choice.value === affinity)?.label ?? affinity;
}

/**
 * Sums a pool up in one line: how it places calls and how many targets it has.
 *
 * @param pool - The pool's strategy and affinity.
 * @param targetCount - How many targets it has.
 * @returns Such as "Least busy · sticky · 2 targets".
 */
export function poolSummary(pool: Pick<PoolFieldsFragment, 'strategy' | 'affinity'>, targetCount: number): string {
  return joinStats(
    strategyLabel(pool.strategy),
    pool.affinity === PoolsAffinityEnum.Sticky && 'sticky',
    targetCount === 0 ? 'No targets' : formatCount(targetCount, 'target'),
  );
}
