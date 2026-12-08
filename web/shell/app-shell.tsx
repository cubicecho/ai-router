import { createLink, Outlet, useRouterState } from '@tanstack/react-router';
import { AppBarItem, Sidebar, SidebarItem } from '@/components/sidebar';
import { SidebarLayout } from '@/components/split-layout';
import { Route } from '@/components/ui/icons';
import { APP_NAME } from '@/consts';
import { PLACES } from '@/shell/places';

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

/** The frame every page renders inside: the sidebar on a wide screen, a bar on a narrow one. */
export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isActive = (to: string): boolean => pathname.startsWith(to);
  return (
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
          contentSlot={PLACES.map(({ to, label, icon: Icon }) => (
            <SidebarLink key={to} to={to} label={label} iconSlot={<Icon />} active={isActive(to)} />
          ))}
        />
      }
      brandSlot={<Route className="size-4" aria-label={APP_NAME} />}
      navSlot={PLACES.map(({ to, label, icon: Icon }) => (
        <BarLink key={to} to={to} label={label} iconSlot={<Icon />} active={isActive(to)} />
      ))}
      navLabel="Main"
      contentSlot={<Outlet />}
    />
  );
}
