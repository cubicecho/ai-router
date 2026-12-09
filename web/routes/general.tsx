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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

/** One switch's change. */
interface FeatureToggle {
  feature: Feature;
  isOn: boolean;
}

/** General: which parts of the app are on, the theme, and the version. */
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
