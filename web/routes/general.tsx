import { useMutation } from '@tanstack/react-query';
import { SetFeaturesDocument } from '@/__generated__/graphql';
import { FEATURE_PARTS, type Feature, switchBlocked } from '@/app/features';
import { useAppInfo, useFeatures } from '@/app/features-context';
import { APP_QUERY_KEYS } from '@/app/query-keys';
import { THEME_OPTIONS, themeOf } from '@/app/theme';
import { useTheme } from '@/app/use-theme';
import { CardLayout } from '@/components/card-layout';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';
import { claudeCodeCommand } from '@/workspaces/settings/connect-snippets';
import { adminDoor } from '@/workspaces/settings/doors';

/** One switch's change. */
interface FeatureToggle {
  feature: Feature;
  isOn: boolean;
}

/**
 * The management API's MCP URL, with the command that adds it to Claude Code.
 *
 * @returns The card.
 */
function ManagementCard() {
  const toast = useToast();
  const door = adminDoor(window.location.origin);
  const command = claudeCodeCommand(door.url, door.label);
  return (
    <CardLayout
      level={2}
      title="Management"
      description="This app's settings as MCP tools, for an agent to set it up: workspaces, servers, providers and runners. There is no key: use it only on a network you trust."
      contentSlot={
        <div className="flex flex-col gap-4">
          <PropertyList
            contentSlot={
              <PropertyRow
                label="MCP URL"
                value={door.url}
                code
                copyValue={door.url}
                copyLabel="Copy the management MCP URL"
              />
            }
          />
          <CodeBlock
            title="Claude Code"
            language="bash"
            content={command}
            actionSlot={
              <CopyButton
                value={command}
                onError={() => toast('The browser refused the clipboard. Select the text and copy it instead.')}
              />
            }
          />
        </div>
      }
    />
  );
}

/** General: which parts of the app are on, how to manage it over MCP, the theme, and the version. */
export function GeneralRoute() {
  const features = useFeatures();
  const appInfo = useAppInfo();
  const invalidate = useInvalidate();
  const [theme, setTheme] = useTheme();
  const toggle = useMutation({
    mutationFn: ({ feature, isOn }: FeatureToggle) => request(SetFeaturesDocument, { ...features, [feature]: isOn }),
    onSuccess: () => invalidate(APP_QUERY_KEYS.app),
    meta: { success: 'Saved' },
  });
  return (
    <SettingsTabLayout
      description="What this install does. A part that is off answers 404 on its URLs, and its settings are hidden."
      contentSlot={
        <>
          <CardLayout
            level={2}
            title="Parts"
            contentSlot={
              <List
                label="Parts"
                contentSlot={FEATURE_PARTS.map(({ feature, label, description }) => {
                  const isOn =
                    toggle.isPending && toggle.variables.feature === feature
                      ? toggle.variables.isOn
                      : features[feature];
                  const blocked = switchBlocked(features, feature);
                  return (
                    <ListItem
                      key={feature}
                      title={label}
                      description={blocked === null ? description : `${description} ${blocked}`}
                      actionSlot={
                        <Switch
                          checked={isOn}
                          disabled={toggle.isPending || blocked !== null}
                          {...(blocked === null ? {} : { hint: blocked })}
                          aria-label={label}
                          onCheckedChange={(checked) => toggle.mutate({ feature, isOn: checked })}
                        />
                      }
                    />
                  );
                })}
              />
            }
          />
          <ManagementCard />
          <CardLayout
            level={2}
            title="Appearance"
            contentSlot={
              <List
                label="Appearance"
                contentSlot={
                  <ListItem
                    title="Theme"
                    description="Kept in this browser."
                    actionSlot={
                      <Select value={theme} onValueChange={(value) => setTheme(themeOf(value))}>
                        <SelectTrigger aria-label="Theme" className="w-48">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {THEME_OPTIONS.map(({ value, label }) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    }
                  />
                }
              />
            }
          />
          <CardLayout
            level={2}
            title="About"
            contentSlot={
              <PropertyList
                contentSlot={<PropertyRow label="Version" value={appInfo.data?.app.version ?? '…'} code />}
              />
            }
          />
        </>
      }
    />
  );
}
