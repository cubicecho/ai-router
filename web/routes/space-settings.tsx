import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { SpaceSettingsDocument } from '@/__generated__/graphql';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import { DeleteSpaceCard } from '@/spaces/settings/delete-space-card';
import { DoorsCard } from '@/spaces/settings/doors-card';
import { GeneralCard } from '@/spaces/settings/general-card';
import { RunnersCard } from '@/spaces/settings/runners-card';
import { ServersCard } from '@/spaces/settings/servers-card';
import { WorkersCard } from '@/spaces/settings/workers-card';

/** One space's settings: its name and prompt, its URLs, its workers, the models they run (its runners), and its servers. */
export function SpaceSettingsRoute() {
  const { slug } = useParams({ from: '/app/spaces/$slug/settings' });
  const settings = useQuery({
    queryKey: [...SPACES_QUERY_KEYS.bySlug(slug), 'settings'],
    queryFn: () => request(SpaceSettingsDocument, { slug }),
  });
  const space = settings.data?.space;
  return (
    <PageLayout
      width="page"
      title={space === undefined || space === null ? 'Settings' : `${space.name} settings`}
      description="What its tasks may use, how they run, and where apps reach it."
      backSlot={
        <Button
          variant="ghost"
          size="sm"
          iconSlot={<ArrowLeft />}
          linkSlot={<Link to="/spaces/$slug" params={{ slug }} />}
          content="Tasks"
        />
      }
      contentSlot={
        <>
          <LoadState
            query={settings}
            what="the space"
            record={space}
            notFoundLabel="Space not found"
            level={2}
            description={`There is no space with the slug ${slug}. It may have been deleted.`}
            actionSlot={<Button variant="outline" linkSlot={<Link to="/spaces" />} content="All spaces" />}
          />
          {space === undefined || space === null || settings.data === undefined ? null : (
            <>
              {/* Keyed by what it edits, so a save that changed them starts the form from the new values. */}
              <GeneralCard key={`${space.name}\n${space.systemPrompt ?? ''}`} space={space} />
              <DoorsCard slug={space.slug} />
              <WorkersCard space={space} machines={settings.data.machines} />
              {/* Keyed by the saved set, so a save starts the form from what was saved. */}
              <RunnersCard
                key={space.runners.map((runner) => `${runner.id}:${runner.isDefault}`).join(',')}
                space={space}
                providers={settings.data.providers}
                machines={settings.data.machines}
              />
              <ServersCard space={space} servers={settings.data.servers} />
              <DeleteSpaceCard space={space} />
            </>
          )}
        </>
      }
    />
  );
}
