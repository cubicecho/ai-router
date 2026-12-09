import { useMutation, useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { SetWorkspaceRunnersDocument, TestProviderDocument } from '@/__generated__/graphql';
import { useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { formWrapperSlot } from '@/components/form-wrapper';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { useToast } from '@/components/ui/toast';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import {
  claudeModelsOf,
  type HarnessScope,
  type HarnessValue,
  harnessScope,
  isHarness,
  pickKey,
  pickOf,
  providerNameOf,
  type RunnerPick,
  workersInScope,
  workspaceModelName,
} from '@/workspaces/settings/runner-options';
import type { SettingsChoices, SettingsWorkspace } from '@/workspaces/settings/types';

/** What the runners card is given. */
export interface RunnersCardProps {
  workspace: SettingsWorkspace;
  providers: SettingsChoices['providers'];
  machines: SettingsChoices['machines'];
}

/** The card's form: the keys of the picks, sorted, and the default's key ('' for none). */
interface RunnerSet {
  picked: string[];
  defaultKey: string;
}

/** One model a box can be ticked for. */
interface Option {
  pick: RunnerPick;
  /** Why it can't run now, for a pick kept from before; null when it can. */
  warning: string | null;
}

/** What a group of options needs from the card. */
interface OptionRowsProps {
  options: readonly Option[];
  value: RunnerSet;
  /** The saved runners' names, by key. */
  namesByKey: ReadonlyMap<string, string>;
  onToggle: (key: string, isPicked: boolean) => void;
  onMakeDefault: (key: string) => void;
}

/** A provider's answer when asked for its models. */
interface ProviderModels {
  isFetching: boolean;
  /** Why it could not be asked, or null. */
  error: string | null;
  models: readonly string[];
  refetch: () => unknown;
}

/** What a pick is told as when no worker in scope offers its harness. */
const NOT_OFFERED = 'No picked worker offers this.';

/** The scope while no worker has dialled in: everything, so a workspace can be set up before one does. */
const ANYTHING: HarnessScope = { isOffered: true, models: null };

/**
 * Ticks or unticks a pick, keeping one default while any is picked: the first ticked, or the first left.
 *
 * @param value - The set before.
 * @param key - The pick's key.
 * @param isPicked - Whether it is now ticked.
 * @returns The set after.
 */
function toggled(value: RunnerSet, key: string, isPicked: boolean): RunnerSet {
  const picked = isPicked ? [...new Set([...value.picked, key])].sort() : value.picked.filter((other) => other !== key);
  const keepsDefault = value.defaultKey !== '' && picked.includes(value.defaultKey);
  if (keepsDefault) {
    return { picked, defaultKey: value.defaultKey };
  }
  return { picked, defaultKey: isPicked ? key : (picked[0] ?? '') };
}

/**
 * The options of one group, then its picks they leave out, so a pick that can't run now can still be unticked.
 *
 * @param models - The models offered.
 * @param harness - Their harness.
 * @param picks - What is picked of the same group.
 * @param warning - What a pick that isn't offered is told as.
 * @returns The options.
 */
function optionsOf(models: readonly string[], harness: HarnessValue, picks: readonly RunnerPick[], warning: string) {
  const offered: Option[] = models.map((model) => ({ pick: { harness, model }, warning: null }));
  const keys = new Set(offered.map(({ pick }) => pickKey(pick)));
  const kept = picks.filter((pick) => !keys.has(pickKey(pick))).map((pick) => ({ pick, warning }));
  return [...offered, ...kept];
}

/**
 * One group's rows: a box per model, the default's badge, and Make default on the others that are ticked.
 *
 * @param props - The options, the form's value, and what a row changes.
 * @returns The list, or nothing for no options.
 */
function OptionRows({ options, value, namesByKey, onToggle, onMakeDefault }: OptionRowsProps) {
  if (options.length === 0) {
    return null;
  }
  return (
    <List
      label="Models"
      contentSlot={options.map(({ pick, warning }) => {
        const key = pickKey(pick);
        const isPicked = value.picked.includes(key);
        const isDefault = isPicked && value.defaultKey === key;
        const name = namesByKey.get(key);
        const what = `${pick.harness} · ${pick.model}`;
        let action: ReactNode = null;
        if (isDefault) {
          action = <Badge variant="info-soft">Default</Badge>;
        } else if (isPicked) {
          action = (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Make ${what} the default`}
              onClick={() => onMakeDefault(key)}
              content="Make default"
            />
          );
        }
        return (
          <ListItem
            key={key}
            title={pick.model}
            titleClassName="font-mono"
            description={joinStats(
              warning,
              isPicked && name !== undefined && name !== pick.model ? `Runner ${name}` : null,
            )}
            leadingSlot={
              <Checkbox
                checked={isPicked}
                aria-label={`Run tasks on ${what}`}
                onCheckedChange={(checked) => onToggle(key, checked === true)}
              />
            }
            actionSlot={action}
          />
        );
      })}
    />
  );
}

/**
 * What a provider's heading has at its end: a spinner while it is asked, Try again once that failed.
 *
 * @param answer - The provider's answer.
 * @returns The status, or nothing once it answered.
 */
function providerStatus(answer: ProviderModels) {
  if (answer.isFetching) {
    return <Spinner label="Asking for its models" />;
  }
  if (answer.error === null) {
    return undefined;
  }
  return <Button variant="outline" size="sm" onClick={() => answer.refetch()} content="Try again" />;
}

/**
 * A provider's models as `/v1` names them, narrowed to what the workers name when they name any.
 *
 * @param providerName - The provider.
 * @param answer - What it answered.
 * @param scope - What the workers in scope run on agent-core.
 * @returns The models.
 */
function providerModels(providerName: string, answer: ProviderModels, scope: HarnessScope): string[] {
  if (!scope.isOffered) {
    return [];
  }
  return answer.models
    .map((model) => workspaceModelName(providerName, model))
    .filter((model) => scope.models === null || scope.models.has(model));
}

/**
 * The workspace's runners as one set of ticked models, grouped by harness: `claude` with the models its workers name, and
 * `agent-core` with every provider's, each provider asked on its own. Saving replaces the set; the agent-core ones
 * are also the workspace's `/v1` models.
 *
 * @param props - The workspace, the providers, and every machine with its workers.
 * @returns The card.
 */
export function RunnersCard({ workspace, providers, machines }: RunnersCardProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const workers = machines.flatMap((machine) => machine.workers);
  const inScope = workersInScope(workers, new Set(workspace.workers.map((worker) => worker.id)));
  const claudeScope = workers.length === 0 ? ANYTHING : harnessScope(inScope, 'claude');
  const agentScope = workers.length === 0 ? ANYTHING : harnessScope(inScope, 'agent-core');

  const answers = useQueries({
    queries: providers.map((provider) => ({
      queryKey: PROVIDERS_QUERY_KEYS.test(provider.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        (await request(TestProviderDocument, { id: provider.id }, signal)).testProvider,
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const modelsOf = (index: number): ProviderModels => {
    const answer = answers[index];
    const refused = answer?.data?.ok === false ? (answer.data.error ?? 'no reason given') : null;
    return {
      isFetching: answer?.isFetching ?? false,
      error: answer?.error == null ? refused : answer.error.message,
      models: answer?.data?.models ?? [],
      refetch: () => answer?.refetch(),
    };
  };

  const save = useMutation({
    mutationFn: ({ picked, defaultKey }: RunnerSet) =>
      request(SetWorkspaceRunnersDocument, {
        workspace: workspace.slug,
        runners: picked.map(pickOf).filter((pick) => pick !== null),
        default: pickOf(defaultKey),
      }),
    onSuccess: async () => {
      await invalidate(WORKSPACES_QUERY_KEYS.all);
      toast('Saved', 'positive');
    },
  });
  const saved = workspace.runners.flatMap(({ harness, model, name, isDefault }) =>
    isHarness(harness) ? [{ key: pickKey({ harness, model }), name, isDefault }] : [],
  );
  const namesByKey = new Map(saved.map(({ key, name }) => [key, name]));
  const defaultValues: RunnerSet = {
    picked: saved.map(({ key }) => key).sort(),
    defaultKey: saved.find(({ isDefault }) => isDefault)?.key ?? '',
  };
  const form = useAppForm({ defaultValues, onSubmit: ({ value }) => save.mutateAsync(value) });

  /**
   * One group's rows, wired to the form.
   *
   * @param value - The form's value.
   * @param options - The group's options.
   * @returns The rows.
   */
  const rowsOf = (value: RunnerSet, options: readonly Option[]) => (
    <OptionRows
      options={options}
      value={value}
      namesByKey={namesByKey}
      onToggle={(key, isPicked) => {
        const next = toggled(value, key, isPicked);
        form.setFieldValue('picked', next.picked);
        form.setFieldValue('defaultKey', next.defaultKey);
      }}
      onMakeDefault={(key) => form.setFieldValue('defaultKey', key)}
    />
  );

  return (
    <CardLayout
      level={2}
      title="Models"
      description={`What its tasks run on. Each one ticked is a runner a new task can pick, and the default runs a task that picks none. The agent-core ones are also the models apps get on /s/${workspace.slug}/v1.`}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <form.Subscribe selector={(state) => state.values}>
          {(value) => {
            const picks = value.picked.map(pickOf).filter((pick) => pick !== null);
            const claudePicks = picks.filter((pick) => pick.harness === 'claude');
            const agentPicks = picks.filter((pick) => pick.harness === 'agent-core');
            const claudeOptions = optionsOf(
              claudeScope.isOffered ? claudeModelsOf(claudeScope) : [],
              'claude',
              claudePicks,
              NOT_OFFERED,
            );
            const providerNames = new Set(providers.map((provider) => provider.name));
            const orphans = agentPicks.filter((pick) => !providerNames.has(providerNameOf(pick.model) ?? ''));
            return (
              <>
                <Section
                  level={3}
                  title="claude"
                  description="Claude Code in its terminal, on the plan its machine is signed in to."
                  contentSlot={
                    claudeOptions.length === 0 ? (
                      <EmptyState compact title="No picked worker offers Claude Code." />
                    ) : (
                      rowsOf(value, claudeOptions)
                    )
                  }
                />
                <Section
                  level={3}
                  title="agent-core"
                  description={
                    agentScope.isOffered
                      ? 'Our loop, calling the model through the workspace’s /v1. Each provider is asked for its models.'
                      : `Our loop, calling the model through the workspace’s /v1. ${NOT_OFFERED}`
                  }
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
                              linkSlot={<Link to="/providers" />}
                              content="Add a provider"
                            />
                          }
                        />
                      ) : null}
                      {providers.map((provider, index) => {
                        const answer = modelsOf(index);
                        const options = optionsOf(
                          providerModels(provider.name, answer, agentScope),
                          'agent-core',
                          agentPicks.filter((pick) => providerNameOf(pick.model) === provider.name),
                          agentScope.isOffered ? 'The provider does not list it now.' : NOT_OFFERED,
                        );
                        const isEmpty = options.length === 0 && !answer.isFetching && answer.error === null;
                        return (
                          <Section
                            key={provider.id}
                            level={4}
                            title={provider.name}
                            description={
                              answer.error === null ? undefined : `Could not ask for its models: ${answer.error}`
                            }
                            actionSlot={providerStatus(answer)}
                            contentSlot={
                              isEmpty ? <EmptyState compact title="It lists no models." /> : rowsOf(value, options)
                            }
                          />
                        );
                      })}
                      {orphans.length === 0 ? null : (
                        <Section
                          level={4}
                          title="Gone providers"
                          description="Their provider was deleted or renamed. Untick them to save."
                          contentSlot={rowsOf(
                            value,
                            orphans.map((pick) => ({ pick, warning: null })),
                          )}
                        />
                      )}
                    </>
                  }
                />
              </>
            );
          }}
        </form.Subscribe>
      }
      footerActionsSlot={
        <>
          <form.Subscribe selector={(state) => state.isDefaultValue}>
            {(isDefaultValue) => (
              <Button variant="outline" disabled={isDefaultValue} onClick={() => form.reset()} content="Undo changes" />
            )}
          </form.Subscribe>
          <form.SubmitButton isEdit requireChanges />
        </>
      }
    />
  );
}
