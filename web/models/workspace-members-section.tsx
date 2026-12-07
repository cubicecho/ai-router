import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { WorkspaceFieldsFragment } from '@/__generated__/llm-router';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { formatCount } from '@/lib/format';
import { MemberModelsDialog } from './member-models-dialog';
import { membersWith, useSetWorkspaceMembers } from './workspace-members';

/** A provider a workspace may serve, as the section reads it. */
export interface MemberProvider {
  id: string;
  name: string;
  displayName: string | null;
  enabled: boolean;
}

/**
 * Says what a provider gives the workspace.
 *
 * @param provider - The provider.
 * @param isMember - Whether the workspace serves it.
 * @param models - The member's chosen models; null or empty serves every one.
 * @returns One line for under the provider's name.
 */
function memberLine(provider: MemberProvider, isMember: boolean, models: readonly (string | null)[] | null): string {
  if (provider.enabled === false) {
    return 'This provider is off, so it serves no models anywhere.';
  }
  if (isMember === false) {
    return 'Not served here.';
  }
  const count = models?.length ?? 0;
  return count > 0 ? `${formatCount(count, 'model')} chosen` : 'Every model it lists';
}

/** What the members section is given. */
export interface WorkspaceMembersSectionProps {
  /** The workspace whose members the section edits. */
  workspace: WorkspaceFieldsFragment;
  /** Every provider it may serve. */
  providers: readonly MemberProvider[];
}

/**
 * A workspace's members: every provider with a switch that puts it in the workspace, and the choice of which of its
 * models are served. A switch saves at once; the models are chosen in a dialog. Untitled: its tab names it.
 */
export function WorkspaceMembersSection({ workspace, providers }: WorkspaceMembersSectionProps) {
  const setMembers = useSetWorkspaceMembers(workspace.id);
  const [choosing, setChoosing] = useState<MemberProvider | null>(null);

  return (
    <CardLayout
      level={2}
      description="The providers whose models this workspace serves, each as <provider>/<model>."
      contentSlot={
        <>
          {providers.length === 0 ? (
            <EmptyState
              compact
              title="No providers yet."
              actionSlot={
                <Button
                  variant="outline"
                  size="sm"
                  linkSlot={<Link to="/llm-router/providers" />}
                  content="Add a provider"
                />
              }
            />
          ) : (
            <List
              label="Providers"
              contentSlot={providers.map((provider) => {
                const member = workspace.members.find((entry) => entry.providerId === provider.id);
                const isMember = member?.enabled === true;
                const label = provider.displayName ?? provider.name;
                return (
                  <ListItem
                    key={provider.id}
                    title={label}
                    description={memberLine(provider, isMember, member?.models ?? null)}
                    meta={<RowMeta badgesSlot={provider.enabled ? undefined : <Badge variant="outline">Off</Badge>} />}
                    actionSlot={
                      <>
                        {isMember ? (
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Choose ${label}'s models`}
                            onClick={() => setChoosing(provider)}
                            content="Choose models"
                          />
                        ) : null}
                        <Switch
                          checked={isMember}
                          // Each save sends every member: a second sent before the first lands would undo it.
                          disabled={setMembers.isPending}
                          aria-label={`Serve ${label}`}
                          onCheckedChange={(isOn) =>
                            setMembers.mutate(
                              // A member switched off keeps its entry, and with it the models chosen for it.
                              membersWith(workspace, {
                                providerId: provider.id,
                                enabled: isOn,
                                models: member?.models?.filter((model): model is string => model !== null) ?? null,
                              }),
                            )
                          }
                        />
                      </>
                    }
                  />
                );
              })}
            />
          )}
          {choosing === null ? null : (
            <MemberModelsDialog
              key={choosing.id}
              open
              onOpenChange={(open) => setChoosing(open ? choosing : null)}
              workspace={workspace}
              provider={choosing}
            />
          )}
        </>
      }
    />
  );
}
