import { ServerRuntimeState } from '@/__generated__/mcp-router';
import { Badge } from '@/components/ui/badge';

/** How each live state is drawn: its word and its badge. */
const STATES: Readonly<
  Record<
    ServerRuntimeState,
    { label: string; variant: 'positive-soft' | 'warning-soft' | 'destructive-soft' | 'outline' }
  >
> = {
  [ServerRuntimeState.Running]: { label: 'Running', variant: 'positive-soft' },
  [ServerRuntimeState.Starting]: { label: 'Starting', variant: 'warning-soft' },
  [ServerRuntimeState.Stopped]: { label: 'Stopped', variant: 'outline' },
  [ServerRuntimeState.NeedsAuth]: { label: 'Needs sign-in', variant: 'warning-soft' },
  [ServerRuntimeState.Error]: { label: 'Failed', variant: 'destructive-soft' },
};

/** What the badge is given. */
export interface ServerStateBadgeProps {
  /** Its live state; undefined while that is unknown, which draws nothing. */
  state: ServerRuntimeState | undefined;
}

/**
 * A server's live state as a word on a badge. A stopped stdio server is normal: it starts on its next call.
 *
 * @param props - The state.
 * @returns The badge, or null.
 */
export function ServerStateBadge({ state }: ServerStateBadgeProps) {
  if (state === undefined) {
    return null;
  }
  const { label, variant } = STATES[state];
  return <Badge variant={variant}>{label}</Badge>;
}
