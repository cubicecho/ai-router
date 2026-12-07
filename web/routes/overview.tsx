import { Link } from '@tanstack/react-router';
import { CardLayout } from '@/components/card-layout';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { RowMeta } from '@/components/row-meta';
import { UPSTREAM_AREAS, type UpstreamId } from '@/lib/upstreams';
import { UpstreamStatusBadge } from '@/upstreams/upstream-status-badge';
import { type UpstreamStatus, useUpstreams } from '@/upstreams/use-upstreams';

/** The page each area opens on. */
const AREA_HOME: Readonly<Record<UpstreamId, string>> = Object.freeze({
  'agent-router': '/agent-router/agents',
  'llm-router': '/llm-router/providers',
  'mcp-router': '/mcp-router/servers',
});

/**
 * The facts a row shows about an upstream.
 *
 * @param status - Its state.
 * @returns Its version, when it reported one.
 */
function factsOf(status: UpstreamStatus): string[] {
  return status.version === null ? [] : [`Version ${status.version}`];
}

/**
 * The line under an upstream's name: what it serves, and what this server lacks for it.
 *
 * @param status - Its state.
 * @returns The description.
 */
function descriptionOf(status: UpstreamStatus): string {
  const { summary } = UPSTREAM_AREAS[status.id];
  if (status.configured === false) {
    return `Set ${status.urlEnv} on this server to use it. ${summary}`;
  }
  return status.credentialSet ? summary : `${summary} This server sends it no credential.`;
}

/** The first page: the three deployments this UI sits over, and whether each is answering. */
export function OverviewRoute() {
  const upstreams = useUpstreams();
  const rows = upstreams.data ?? [];
  return (
    <PageLayout
      width="page"
      title="Overview"
      description="This UI manages three services. It keeps their credentials on its server, and your browser only ever talks to it."
      contentSlot={
        <>
          <LoadState query={upstreams} what="the services" count={rows.length} />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="Services"
              contentSlot={
                <List
                  label="Services"
                  contentSlot={rows.map((status) => (
                    <ListItem
                      key={status.id}
                      title={`${UPSTREAM_AREAS[status.id].area} · ${status.title}`}
                      description={descriptionOf(status)}
                      meta={<RowMeta facts={factsOf(status)} badgesSlot={<UpstreamStatusBadge status={status} />} />}
                      linkSlot={<Link to={AREA_HOME[status.id]} />}
                    />
                  ))}
                />
              }
            />
          ) : null}
        </>
      }
    />
  );
}
