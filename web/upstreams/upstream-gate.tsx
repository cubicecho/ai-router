import { Outlet } from '@tanstack/react-router';
import { EmptyState } from '@/components/empty-state';
import { PageLayout } from '@/components/page-layout';
import { Server } from '@/components/ui/icons';
import { UPSTREAM_AREAS, type UpstreamId } from '@/lib/upstreams';
import { useUpstreams } from './use-upstreams';

/** What the gate is given. */
export interface UpstreamGateProps {
  upstream: UpstreamId;
}

/**
 * An area's pages, or, when this deployment doesn't name the upstream they need, a page saying how to set it up.
 * An upstream that is set up but not answering still shows its pages: each says what failed where it loads.
 */
export function UpstreamGate({ upstream }: UpstreamGateProps) {
  const upstreams = useUpstreams();
  const status = upstreams.data?.find((entry) => entry.id === upstream);
  // Nothing until the state is known, so an unset upstream's pages never send what can only be refused. A failed
  // read lets the pages try: each says what failed where it loads.
  if (upstreams.isPending) {
    return null;
  }
  if (status === undefined || status.configured) {
    return <Outlet />;
  }
  const { area } = UPSTREAM_AREAS[upstream];
  return (
    <PageLayout
      width="page"
      title={area}
      contentSlot={
        <EmptyState
          iconSlot={<Server />}
          title={`${status.title} isn't set up here`}
          description={`${area} come from ${status.title}. Set ${status.urlEnv} on this server to where it runs, and restart this server.`}
        />
      }
    />
  );
}
