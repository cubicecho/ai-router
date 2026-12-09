import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { useFeatures } from '@/app/features-context';
import { PageLayout } from '@/components/page-layout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FIRST_SETTINGS_TAB, settingsTabAt, settingsTabsFor } from '@/shell/nav';

/** Settings: a tab per thing set up once for every workspace, each at its own URL, for the parts that are on. */
export function SettingsRoute() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const current = settingsTabAt(pathname) ?? FIRST_SETTINGS_TAB;
  const tabs = settingsTabsFor(useFeatures());
  return (
    // Each tab is a link, so a tab is chosen by going to it: arrow keys move the focus and Enter follows it.
    <Tabs value={current.value} activationMode="manual" className="h-full">
      <PageLayout
        width="page"
        title="Settings"
        headerContentSlot={
          <TabsList aria-label="Settings">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value} linkSlot={<Link to={tab.to} />}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        }
        contentSlot={
          <TabsContent value={current.value} className="mt-0">
            <Outlet />
          </TabsContent>
        }
      />
    </Tabs>
  );
}
