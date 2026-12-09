import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { SpacesDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { request } from '@/lib/gql';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import { NewSpaceButton } from '@/spaces/settings/new-space-button';

/** Every space, each opening onto its tasks. */
export function SpacesRoute() {
  const spaces = useQuery({ queryKey: SPACES_QUERY_KEYS.all, queryFn: () => request(SpacesDocument) });
  const rows = spaces.data?.spaces ?? [];
  return (
    <PageLayout
      width="page"
      title="Spaces"
      description="Where tasks get done. Open one to see its tasks."
      actionSlot={<NewSpaceButton />}
      contentSlot={
        <>
          <LoadState query={spaces} what="the spaces" count={rows.length} />
          {rows.length > 0 ? (
            <CardLayout
              level={2}
              title="Spaces"
              contentSlot={
                <List
                  label="Spaces"
                  contentSlot={rows.map((space) => (
                    <ListItem
                      key={space.id}
                      title={space.name}
                      description={`/s/${space.slug}`}
                      linkSlot={<Link to="/spaces/$slug" params={{ slug: space.slug }} />}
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
