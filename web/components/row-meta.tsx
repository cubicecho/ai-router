import { Children, type ReactNode } from 'react';
import { hasSlot, type SlotNode } from '@/lib/utils';

// A list row's title is the display name (or the name), its description one line joined by `joinStats`, and its meta
// a `RowMeta`. Badges: `outline` off, `warning-soft` blocks use, `info-soft` wants a look, `positive-soft` set or
// worked, `destructive-soft` failed or ran out, `secondary` a plain fact.

/** What a row's far end is given. */
export interface RowMetaProps {
  /**
   * The small grey facts, in order: a name, a count, a time. Absent ones (`null`, `undefined`, `false`) are skipped.
   * An element among them carries a `key`, as in any array.
   */
  facts?: readonly ReactNode[] | undefined;
  /** The badges after the facts: what state the thing is in. */
  badgesSlot?: SlotNode | undefined;
}

/** A list row's far end: its facts, muted and spaced alike on every list, then its badges. */
export function RowMeta({ facts = [], badgesSlot }: RowMetaProps) {
  return (
    <span className="flex items-center gap-4 text-foreground/60 text-xs tabular-nums">
      {Children.map(Children.toArray(facts), (fact) => (
        <span>{fact}</span>
      ))}
      {hasSlot(badgesSlot) ? <span className="flex items-center gap-1">{badgesSlot}</span> : null}
    </span>
  );
}

/**
 * The name as a row's first fact, for a row whose title is its display name.
 *
 * @param displayName - What it is called for people, if anything.
 * @param name - The name agents and configs use.
 * @returns The name in monospace, or `null` when the title already is the name.
 */
export function rowNameFact(displayName: string | null | undefined, name: string): ReactNode {
  const isTitleTheName = displayName === null || displayName === undefined || displayName === name;
  return isTitleTheName ? null : (
    <span key="name" className="font-mono">
      {name}
    </span>
  );
}
