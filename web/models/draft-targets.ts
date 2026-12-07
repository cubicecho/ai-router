import type { PoolFieldsFragment } from '@/__generated__/llm-router';

/** One target as the targets dialog holds it. */
export interface DraftTarget {
  /** Tells two rows apart, since a pool may list one target twice to give it more of the calls. */
  key: number;
  providerId: string;
  providerName: string;
  model: string;
}

/**
 * A pool's targets as the dialog starts from them.
 *
 * @param targets - The pool's targets, in order.
 * @returns One draft per target, in the same order, keyed by its place.
 */
export function draftTargetsOf(targets: PoolFieldsFragment['targets']): DraftTarget[] {
  return targets.map((target, index) => ({
    key: index,
    providerId: target.provider.id,
    providerName: target.provider.name,
    model: target.model,
  }));
}

/**
 * The key for a target added to the list, unused by any already there.
 *
 * @param targets - The list as it stands.
 * @returns One past the highest key, or 0 for an empty list.
 */
export function nextDraftKey(targets: readonly DraftTarget[]): number {
  return targets.reduce((next, target) => Math.max(next, target.key + 1), 0);
}
