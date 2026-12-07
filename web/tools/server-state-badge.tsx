import { ServerRuntimeState } from '@/__generated__/mcp-router';
import { StatusBadge, type StatusLook } from '@/components/ui/status-badge';

/** How each live state is drawn: its word and its badge. */
const STATES = {
  [ServerRuntimeState.Running]: { label: 'Running', variant: 'positive-soft' },
  [ServerRuntimeState.Starting]: { label: 'Starting', variant: 'warning-soft' },
  [ServerRuntimeState.Stopped]: { label: 'Stopped', variant: 'outline' },
  [ServerRuntimeState.NeedsAuth]: { label: 'Needs sign-in', variant: 'warning-soft' },
  [ServerRuntimeState.Error]: { label: 'Failed', variant: 'destructive-soft' },
} as const satisfies Record<ServerRuntimeState, StatusLook>;

/** What the badge is given. */
export interface ServerStateBadgeProps {
  /** Its live state; undefined while that is unknown, which draws nothing. */
  state: ServerRuntimeState | undefined;
}

/**
 * A server's live state as a word on a badge, or nothing while it is unknown. A stopped stdio server is normal: it
 * starts on its next call.
 */
export function ServerStateBadge({ state }: ServerStateBadgeProps) {
  if (state === undefined) {
    return null;
  }
  return <StatusBadge status={state} statuses={STATES} />;
}
