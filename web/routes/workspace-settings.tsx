import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { WorkspaceSettingsDocument } from '@/__generated__/graphql';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from '@/components/ui/icons';
import { request } from '@/lib/gql';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import { DeleteWorkspaceCard } from '@/workspaces/settings/delete-workspace-card';
import { DoorsCard } from '@/workspaces/settings/doors-card';
import { GeneralCard } from '@/workspaces/settings/general-card';
import { RunnersCard } from '@/workspaces/settings/runners-card';
import { ServersCard } from '@/workspaces/settings/servers-card';
import { WorkersCard } from '@/workspaces/settings/workers-card';

/** One workspace's settings: its name and prompt, its URLs, its workers, the models they run (its runners), and its servers. */
export function WorkspaceSettingsRoute() {
  const { slug } = useParams({ from: '/app/workspaces/$slug/settings' });
  const settings = useQuery({
    queryKey: [...WORKSPACES_QUERY_KEYS.bySlug(slug), 'settings'],
    queryFn: () => request(WorkspaceSettingsDocument, { slug }),
  });
  const workspace = settings.data?.workspace;
  return (
    <PageLayout
      width="page"
      title={workspace === undefined || workspace === null ? 'Settings' : `${workspace.name} settings`}
      description="What its tasks may use, how they run, and where apps reach it."
      backSlot={
        <Button
          variant="ghost"
          size="sm"
          iconSlot={<ArrowLeft />}
          linkSlot={<Link to="/workspaces/$slug" params={{ slug }} />}
          content="Tasks"
        />
      }
      contentSlot={
        <>
          <LoadState
            query={settings}
            what="the workspace"
            record={workspace}
            notFoundLabel="Workspace not found"
            level={2}
            description={`There is no workspace with the slug ${slug}. It may have been deleted.`}
            actionSlot={<Button variant="outline" linkSlot={<Link to="/workspaces" />} content="All workspaces" />}
          />
          {workspace === undefined || workspace === null || settings.data === undefined ? null : (
            <>
              {/* Keyed by what it edits, so a save that changed them starts the form from the new values. */}
              <GeneralCard key={workspace.name} workspace={workspace} />
              <DoorsCard slug={workspace.slug} />
              <WorkersCard workspace={workspace} machines={settings.data.machines} />
              {/* Keyed by the saved set, so a save starts the form from what was saved. */}
              <RunnersCard
                key={workspace.runners.map((runner) => `${runner.id}:${runner.isDefault}`).join(',')}
                workspace={workspace}
                providers={settings.data.providers}
                machines={settings.data.machines}
              />
              <ServersCard workspace={workspace} servers={settings.data.servers} />
              <DeleteWorkspaceCard workspace={workspace} />
            </>
          )}
        </>
      }
    />
  );
}
