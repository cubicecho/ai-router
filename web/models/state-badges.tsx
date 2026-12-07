import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';
import type { SlotNode } from '@/lib/utils';

/** A state a provider, pool or workspace can be in that its name wears as a badge. */
type RecordState = 'keySet' | 'off';

/** How each state is drawn. */
const RECORD_STATES = {
  keySet: { label: 'Key set', variant: 'positive-soft' },
  off: { label: 'Off', variant: 'outline' },
} as const satisfies Record<RecordState, StatusLook>;

/** Whether a provider has an API key, as its overview says it. */
const API_KEY_STATES = {
  set: { label: 'Set', variant: 'positive-soft' },
  none: { label: 'None', variant: 'outline' },
} as const satisfies Record<'set' | 'none', StatusLook>;

/** What `stateBadges` reads off a record. */
export interface RecordStateOf {
  /** Whether it takes calls; off wears "Off". */
  enabled: boolean;
  /** A provider's: whether it has an API key, which wears "Key set". */
  apiKeySet?: boolean | undefined;
}

/**
 * The badges a provider, pool or workspace wears beside its name, on its row and its page.
 *
 * @param record - Whether it takes calls, and a provider's key.
 * @returns "Key set" and "Off" as they apply, or null when neither does.
 */
export function stateBadges({ enabled, apiKeySet = false }: RecordStateOf): SlotNode {
  const states: RecordState[] = [];
  if (apiKeySet) {
    states.push('keySet');
  }
  if (!enabled) {
    states.push('off');
  }
  return states.length === 0
    ? null
    : states.map((state) => <StatusBadge key={state} status={state} statuses={RECORD_STATES} />);
}

/** Whether a provider has an API key: "Set" or "None". */
export function ApiKeyBadge({ isSet }: { isSet: boolean }) {
  return <StatusBadge status={isSet ? 'set' : 'none'} statuses={API_KEY_STATES} />;
}
