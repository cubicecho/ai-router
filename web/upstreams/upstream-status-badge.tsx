import { Badge } from '@/components/ui/badge';
import type { UpstreamStatus } from './use-upstreams';

/** What the badge is given. */
export interface UpstreamStatusBadgeProps {
  status: Pick<UpstreamStatus, 'configured' | 'reachable'>;
}

/** Where an upstream stands: its words say it, and the colour repeats them. */
export function UpstreamStatusBadge({ status }: UpstreamStatusBadgeProps) {
  if (status.configured === false) {
    return <Badge variant="secondary">Not set up</Badge>;
  }
  return status.reachable ? (
    <Badge variant="positive-soft">Answering</Badge>
  ) : (
    <Badge variant="destructive-soft">Not answering</Badge>
  );
}
