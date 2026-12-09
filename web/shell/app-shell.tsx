import { createLink, Outlet, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';
import { AppBarItem, Sidebar, SidebarItem } from '@/components/sidebar';
import { SidebarLayout } from '@/components/split-layout';
import { Route, Settings } from '@/components/ui/icons';
import { APP_NAME } from '@/consts';
import { SETTINGS_PATH, settingsTabAt, spaceSlugAt } from '@/shell/nav';
import { SpacesMenu } from '@/shell/spaces-menu';
import { SpacesSection } from '@/shell/spaces-section';
import { NewSpaceDialog } from '@/spaces/new-space';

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
 * The frame every page renders inside: on a wide screen a sidebar of the spaces with Settings at its foot, on a
 * narrow one a bar with a spaces menu and a Settings icon.
 *
 * @returns The shell, with the page in it.
 */
export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [isCreatingSpace, setIsCreatingSpace] = useState(false);
  const currentSlug = spaceSlugAt(pathname);
  const isInSettings = settingsTabAt(pathname) !== undefined;
  const openNewSpace = () => setIsCreatingSpace(true);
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
            contentSlot={<SpacesSection currentSlug={currentSlug} onCreate={openNewSpace} />}
            footerSlot={
              <SidebarLink to={SETTINGS_PATH} label="Settings" iconSlot={<Settings />} active={isInSettings} />
            }
          />
        }
        brandSlot={<Route className="size-4" aria-label={APP_NAME} />}
        navSlot={
          <>
            <SpacesMenu currentSlug={currentSlug} onCreate={openNewSpace} />
            <BarLink to={SETTINGS_PATH} label="Settings" iconSlot={<Settings />} active={isInSettings} />
          </>
        }
        navLabel="Main"
        contentSlot={<Outlet />}
      />
      {isCreatingSpace ? <NewSpaceDialog onOpenChange={setIsCreatingSpace} /> : null}
    </>
  );
}
