import { useMutation } from '@tanstack/react-query';
import { SetFeaturesDocument } from '@/__generated__/graphql';
import { FEATURE_PARTS, type Feature, switchBlocked } from '@/app/features';
import { useAppInfo, useFeatures } from '@/app/features-context';
import { APP_QUERY_KEYS } from '@/app/query-keys';
import { CardLayout } from '@/components/card-layout';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SettingsTabLayout } from '@/shell/settings-tab-layout';

/** One switch's change. */
interface FeatureToggle {
  feature: Feature;
  isOn: boolean;
}

/** General: which parts of the app are on, and its version. */
export function GeneralRoute() {
  const features = useFeatures();
  const appInfo = useAppInfo();
  const invalidate = useInvalidate();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: ({ feature, isOn }: FeatureToggle) => request(SetFeaturesDocument, { ...features, [feature]: isOn }),
    onSuccess: async () => {
      await invalidate(APP_QUERY_KEYS.app);
      toast('Saved', 'positive');
    },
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
