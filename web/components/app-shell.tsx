import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createLink, Navigate, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { Fragment } from 'react';
import { AppBarItem, Sidebar, SidebarItem, SidebarSection } from '@/components/sidebar';
import { SidebarLayout } from '@/components/split-layout';
import { LogOut, Route } from '@/components/ui/icons';
import { Separator } from '@/components/ui/separator';
import { APP_NAME } from '@/consts';
import { LOCAL_PERSON_ID, readSession, SESSION_QUERY_KEY, signOut } from '@/lib/session';
import { UPSTREAM_AREAS, UPSTREAM_IDS } from '@/lib/upstreams';
import { OVERVIEW_PLACE, UPSTREAM_PLACES } from '@/upstreams/places';

/** The places, one group per upstream, each named for what it serves and which service serves it. */
const PLACE_GROUPS = UPSTREAM_IDS.map((upstream) => ({
  label: `${UPSTREAM_AREAS[upstream].area} · ${upstream}`,
  places: UPSTREAM_PLACES[upstream],
}));

/** The overview's icon, as a component to draw. */
const { icon: OverviewIcon } = OVERVIEW_PLACE;

// The row and the bar's icon name no router; the router supplies the `href` and the click.
const SidebarLink = createLink(SidebarItem);
const BarLink = createLink(AppBarItem);

/** The router's name at the top of the sidebar. */
function Brand() {
  return (
    <div className="flex items-center gap-2 px-2 py-1 font-semibold text-sm tracking-tight">
      <Route className="size-4" />
      {APP_NAME}
    </div>
  );
}

/** The frame every signed-in page renders inside: the sidebar on a wide screen, a bar on a narrow one. */
export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Where to come back to after sign-in, with the page's tab and filters.
  const href = useRouterState({ select: (state) => state.location.href });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: readSession });
  const person = session.data?.person ?? null;
  // The phone's bar has no groups: every place, in the sidebar's order.
  const barPlaces = [OVERVIEW_PLACE, ...PLACE_GROUPS.flatMap((group) => group.places)];
  const isActive = (to: string): boolean => pathname.startsWith(to);
  // On a trusted network there is nobody to sign out: the next page would sign them straight back in.
  const canSignOut = session.data?.providerName != null && person !== null && person.id !== LOCAL_PERSON_ID;
  const signOutLabel = person === null ? 'Sign out' : `Sign out ${person.name}`;

  const leave = useMutation({
    mutationFn: signOut,
    onSettled: () => {
      queryClient.clear();
      void navigate({ to: '/login' });
    },
    meta: { quiet: true },
  });

  if (session.data !== undefined && person === null) {
    return <Navigate to="/login" search={{ next: href }} replace />;
  }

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
          contentSlot={[
            <SidebarLink
              key={OVERVIEW_PLACE.to}
              to={OVERVIEW_PLACE.to}
              label={OVERVIEW_PLACE.label}
              iconSlot={<OverviewIcon />}
              active={isActive(OVERVIEW_PLACE.to)}
            />,
            ...PLACE_GROUPS.map((group) => (
              <Fragment key={group.label}>
                <Separator className="my-2" />
                <SidebarSection
                  as="nav"
                  title={group.label}
                  contentSlot={group.places.map(({ to, label, icon: Icon }) => (
                    <SidebarLink key={to} to={to} label={label} iconSlot={<Icon />} active={isActive(to)} />
                  ))}
                />
              </Fragment>
            )),
          ]}
          footerSlot={
            canSignOut ? (
              <SidebarItem label={signOutLabel} iconSlot={<LogOut />} onClick={() => leave.mutate()} />
            ) : undefined
          }
        />
      }
      brandSlot={<Route className="size-4" aria-label={APP_NAME} />}
      navSlot={barPlaces.map(({ to, label, icon: Icon }) => (
        <BarLink key={to} to={to} label={label} iconSlot={<Icon />} active={isActive(to)} />
      ))}
      navLabel="Main"
      actionSlot={
        canSignOut ? <AppBarItem label="Sign out" iconSlot={<LogOut />} onClick={() => leave.mutate()} /> : undefined
      }
      contentSlot={<Outlet />}
    />
  );
}
