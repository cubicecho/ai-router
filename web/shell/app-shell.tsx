import { createLink, Outlet, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';
import { hasWorkspaces } from '@/app/features';
import { FeaturesProvider, useAppInfo } from '@/app/features-context';
import { LoadState } from '@/components/load-state';
import { AppBarItem, Sidebar, SidebarItem } from '@/components/sidebar';
import { SidebarLayout } from '@/components/split-layout';
import { Route, Settings } from '@/components/ui/icons';
import { APP_NAME } from '@/consts';
import { SETTINGS_PATH, settingsTabAt, workspaceSlugAt } from '@/shell/nav';
import { StatusFooter } from '@/shell/status-footer';
import { WorkspacesMenu } from '@/shell/workspaces-menu';
import { WorkspacesSection } from '@/shell/workspaces-section';
import { NewWorkspaceDialog } from '@/workspaces/new-workspace';

// The row and the bar's icon name no router; the router supplies the `href` and the click.
const SidebarLink = createLink(SidebarItem);
const BarLink = createLink(AppBarItem);

/** The app's name at the top of the sidebar. */
function Brand() {
  return (
    <div className="flex items-center gap-2 px-2 py-1 font-semibold text-sm tracking-tight">
      <Route className="size-4" />
      {APP_NAME}
    </div>
  );
}

/**
 * The frame every page renders inside: on a wide screen a sidebar of the workspaces with Settings at its foot, on a
 * narrow one a bar with a workspaces menu and a Settings icon. It reads which parts are on once, for every page; with
 * tools and agents both off there are no workspaces to list.
 *
 * @returns The shell, with the page in it.
 */
export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [isCreatingWorkspace, setIsCreatingWorkspace] = useState(false);
  const currentSlug = workspaceSlugAt(pathname);
  const isInSettings = settingsTabAt(pathname) !== undefined;
  const openNewWorkspace = () => setIsCreatingWorkspace(true);
  const appInfo = useAppInfo();
  const features = appInfo.data?.app.features;
  const showsWorkspaces = features !== undefined && hasWorkspaces(features);
  return (
    <>
      <SidebarLayout
        className="h-svh w-screen overflow-hidden bg-background text-foreground"
        sidebarPosition="start"
        sidebarWidth="auto"
        divider="none"
        sidebarHideBelow="md"
        sidebarSlot={
          <Sidebar
            label="Main"
            headerSlot={<Brand />}
            contentSlot={
              showsWorkspaces ? <WorkspacesSection currentSlug={currentSlug} onCreate={openNewWorkspace} /> : null
            }
            footerSlot={
              <>
                {features === undefined ? null : <StatusFooter features={features} />}
                <SidebarLink to={SETTINGS_PATH} label="Settings" iconSlot={<Settings />} active={isInSettings} />
              </>
            }
          />
        }
        brandSlot={<Route className="size-4" aria-label={APP_NAME} />}
        navSlot={
          <>
            {showsWorkspaces ? <WorkspacesMenu currentSlug={currentSlug} onCreate={openNewWorkspace} /> : null}
            <BarLink to={SETTINGS_PATH} label="Settings" iconSlot={<Settings />} active={isInSettings} />
          </>
        }
        navLabel="Main"
        contentSlot={
          features === undefined ? (
            <LoadState query={appInfo} what="the app" record={appInfo.data?.app} notFoundLabel="App not found" />
          ) : (
            <FeaturesProvider value={features}>
              <Outlet />
            </FeaturesProvider>
          )
        }
      />
      {isCreatingWorkspace ? <NewWorkspaceDialog onOpenChange={setIsCreatingWorkspace} /> : null}
    </>
  );
}
