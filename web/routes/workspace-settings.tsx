import { Link, Outlet, useParams, useRouterState } from '@tanstack/react-router';
import { useFeatures } from '@/app/features-context';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { workspaceTabAt, workspaceTabsFor } from '@/workspaces/settings/tabs';
import { useWorkspaceSettings } from '@/workspaces/settings/use-workspace-settings';

/** One workspace, opened from the sidebar: a tab per part of it, each at its own URL. */
export function WorkspaceSettingsRoute() {
  const { slug } = useParams({ from: '/app/workspaces/$slug' });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const current = workspaceTabAt(pathname);
  const tabs = workspaceTabsFor(useFeatures());
  const settings = useWorkspaceSettings();
  const workspace = settings.data?.workspace;
  const isLoaded = workspace !== undefined && workspace !== null;
  return (
    // Each tab is a link, so a tab is chosen by going to it: arrow keys move the focus and Enter follows it.
    <Tabs value={current.value} activationMode="manual" className="h-full">
      <PageLayout
        width="page"
        title={workspace?.name ?? slug}
        description="Where apps reach it, what its agents may use, and where they run."
        headerContentSlot={
          isLoaded ? (
            <TabsList aria-label={`${workspace.name} workspace`}>
              {tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value} linkSlot={<Link to={tab.to} params={{ slug }} />}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          ) : undefined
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
              actionSlot={
                <Button variant="outline" linkSlot={<Link to="/settings/workspaces" />} content="All workspaces" />
              }
            />
            {isLoaded ? (
              <TabsContent value={current.value} className="mt-0">
                <Outlet />
              </TabsContent>
            ) : null}
          </>
        }
      />
    </Tabs>
  );
}
