import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DeleteSpaceDocument, type SpacesQuery } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { DEFAULT_SPACE } from '@/consts';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';
import { NewSpaceButton } from '@/spaces/new-space';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import { useSpaces } from '@/spaces/use-spaces';

/** One space in the list. */
type SpaceRowSpace = SpacesQuery['spaces'][number];

/** What a space's row is given. */
interface SpaceRowProps {
  space: SpaceRowSpace;
}

/**
 * A space, opening onto its tasks, with a Delete that wants its slug typed. The default space has none: the app
 * opens on it.
 *
 * @param props - The space.
 * @returns The row.
 */
function SpaceRow({ space }: SpaceRowProps) {
  const invalidate = useInvalidate();
  const remove = useMutation({
    mutationFn: () => request(DeleteSpaceDocument, { id: space.id }),
    onSuccess: () => invalidate(SPACES_QUERY_KEYS.all),
  });
  const isDefault = space.slug === DEFAULT_SPACE;
  return (
    <ListItem
      title={space.name}
      description={`/s/${space.slug}`}
      linkSlot={<Link to="/spaces/$slug" params={{ slug: space.slug }} />}
      actionSlot={
        isDefault ? undefined : (
          <ConfirmButton
            title={`Delete ${space.name}?`}
            description="Its tasks, their runs, its runners and its lists go with it, and apps calling its URLs get 404. It cannot be undone."
            requireText={space.slug}
            loading={remove.isPending}
            onConfirm={() => remove.mutate()}
            size="sm"
            content="Delete"
          />
        )
      }
    />
  );
}

/** The Spaces tab: every space, with New space and a Delete on each. */
export function SpacesRoute() {
  const { query, spaces } = useSpaces();
  return (
    <SettingsTabLayout
      description="Where tasks get done, each with its own models, servers, runners and URLs."
      actionSlot={<NewSpaceButton />}
      contentSlot={
        <>
          <LoadState query={query} what="the spaces" count={spaces.length} />
          {spaces.length > 0 ? (
            <CardLayout
              level={2}
              title="All spaces"
              contentSlot={
                <List label="Spaces" contentSlot={spaces.map((space) => <SpaceRow key={space.id} space={space} />)} />
              }
            />
          ) : null}
        </>
      }
    />
  );
}
