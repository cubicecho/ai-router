import { useMutation, useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { SetWorkspaceRunnersDocument, TestProviderDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import type { SlotNode } from '@/lib/utils';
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
  type RouterModelHarness,
  type RunnerPick,
  routerModelsOf,
  workersInScope,
} from '@/workspaces/settings/runner-options';
import type { SettingsChoices, SettingsWorkspace } from '@/workspaces/settings/types';

/** What the runners card is given. */
export interface RunnersCardProps {
  workspace: SettingsWorkspace;
  providers: SettingsChoices['providers'];
  pools: SettingsChoices['pools'];
  machines: SettingsChoices['machines'];
}

/** One model a switch can be turned on for. */
interface Option {
  pick: RunnerPick;
  /** Why it can't run now, for a pick kept from before; null when it can. */
  warning: string | null;
}

/** What a group of options needs from the card. */
interface OptionRowsProps {
  options: readonly Option[];
  /** The picks' keys, as saved or as being saved. */
  picked: readonly string[];
  /** The saved runners' names, by key. */
  namesByKey: ReadonlyMap<string, string>;
  /** Whether a save is on its way, which holds every switch until it lands. */
  isSaving: boolean;
  onToggle: (key: string, isPicked: boolean) => void;
}

/** A provider's answer when asked for its models. */
interface ProviderModels {
  isFetching: boolean;
  /** Why it could not be asked, or null. */
  error: string | null;
  models: readonly string[];
  refetch: () => unknown;
}

/** What a group of models on `/v1` needs from the card: one harness's, picked from every provider's models. */
interface RouterModelSectionProps {
  harness: RouterModelHarness;
  /** What the harness is, in a sentence. */
  about: string;
  /** What the workers in scope run on it. */
  scope: HarnessScope;
  providers: SettingsChoices['providers'];
  /** The pools, whose names are models on `/v1` too. */
  pools: SettingsChoices['pools'];
  /** Each provider's answer, by its index in `providers`. */
  modelsOf: (index: number) => ProviderModels;
  /** What is picked on this harness. */
  picks: readonly RunnerPick[];
  /** Draws a group's rows. */
  rowsOf: (options: readonly Option[]) => SlotNode;
}

/** What a pick is told as when no worker in scope offers its harness. */
const NOT_OFFERED = 'No picked worker offers this.';

/** What a pick is told as when its provider is turned off. */
const PROVIDER_OFF = 'Its provider is turned off, so tasks on it fail.';

/** What a pick is told as when its pool is turned off. */
const POOL_OFF = 'Its pool is turned off, so tasks on it fail.';

/** The scope while no worker has dialled in: everything, so a workspace can be set up before one does. */
const ANYTHING: HarnessScope = { isOffered: true, models: null };

/**
 * Turns a pick on or off.
 *
 * @param picked - The picks' keys before, sorted.
 * @param key - The pick's key.
 * @param isPicked - Whether it is now on.
 * @returns The picks' keys after, sorted.
 */
function toggled(picked: readonly string[], key: string, isPicked: boolean): string[] {
  return isPicked ? [...new Set([...picked, key])].sort() : picked.filter((other) => other !== key);
}

/**
 * The options of one group, then its picks they leave out, so a pick that can't run now can still be turned off.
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
 * One group's rows: a switch per model, which saves at once.
 *
 * @param props - The options, what is picked, and what a row changes.
 * @returns The list, or nothing for no options.
 */
function OptionRows({ options, picked, namesByKey, isSaving, onToggle }: OptionRowsProps) {
  if (options.length === 0) {
    return null;
  }
  return (
    <List
      label="Models"
      contentSlot={options.map(({ pick, warning }) => {
        const key = pickKey(pick);
        const isPicked = picked.includes(key);
        const name = namesByKey.get(key);
        const what = `${pick.harness} · ${pick.model}`;
        return (
          <ListItem
            key={key}
            title={pick.model}
            titleClassName="font-mono"
            description={joinStats(
              warning,
              isPicked && name !== undefined && name !== pick.model ? `Runner ${name}` : null,
            )}
            actionSlot={
              <Switch
                checked={isPicked}
                disabled={isSaving}
                aria-label={`Run tasks on ${what}`}
                onCheckedChange={(checked) => onToggle(key, checked)}
              />
            }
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
 * One harness that calls models on the app's `/v1`: a section per provider with its models, each provider asked on its
 * own with its own Try again, then the pools that are on, then the picks whose provider or pool is gone.
 *
 * @param props - The harness, what the workers run on it, the providers and their answers, the pools, and its picks.
 * @returns The section.
 */
function RouterModelSection({
  harness,
  about,
  scope,
  providers,
  pools,
  modelsOf,
  picks,
  rowsOf,
}: RouterModelSectionProps) {
  const providerNames = new Set(providers.map((provider) => provider.name));
  const poolNames = new Set(pools.map((pool) => pool.name));
  const isPoolPick = (pick: RunnerPick) => providerNameOf(pick.model) === null;
  const orphans = picks.filter((pick) =>
    isPoolPick(pick) ? !poolNames.has(pick.model) : !providerNames.has(providerNameOf(pick.model) ?? ''),
  );
  const poolPicks = picks.filter((pick) => isPoolPick(pick) && poolNames.has(pick.model));
  const onPools = pools.filter((pool) => pool.enabled).map((pool) => pool.name);
  const poolOptions = optionsOf(
    scope.isOffered ? onPools.filter((name) => scope.models === null || scope.models.has(name)) : [],
    harness,
    poolPicks,
    scope.isOffered ? POOL_OFF : NOT_OFFERED,
  );
  return (
    <Section
      level={3}
      title={harness}
      description={scope.isOffered ? `${about} Each provider is asked for its models.` : `${about} ${NOT_OFFERED}`}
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
                  linkSlot={<Link to="/settings/providers" />}
                  content="Add a provider"
                />
              }
            />
          ) : null}
          {providers.map((provider, index) => {
            const ownPicks = picks.filter((pick) => providerNameOf(pick.model) === provider.name);
            if (!provider.enabled) {
              const options = optionsOf([], harness, ownPicks, PROVIDER_OFF);
              return (
                <Section
                  key={provider.id}
                  level={4}
                  title={provider.name}
                  description="Turned off on the Providers page: its models can't be picked."
                  contentSlot={options.length === 0 ? <EmptyState compact title="Turned off." /> : rowsOf(options)}
                />
              );
            }
            const answer = modelsOf(index);
            const options = optionsOf(
              routerModelsOf(provider.name, answer.models, scope),
              harness,
              ownPicks,
              scope.isOffered ? 'The provider does not list it now.' : NOT_OFFERED,
            );
            const isEmpty = options.length === 0 && !answer.isFetching && answer.error === null;
            return (
              <Section
                key={provider.id}
                level={4}
                title={provider.name}
                description={answer.error === null ? undefined : `Could not ask for its models: ${answer.error}`}
                actionSlot={providerStatus(answer)}
                contentSlot={isEmpty ? <EmptyState compact title="It lists no models." /> : rowsOf(options)}
              />
            );
          })}
          {poolOptions.length === 0 ? null : (
            <Section
              level={4}
              title="Pools"
              description="Each spreads its calls over several providers' models."
              contentSlot={rowsOf(poolOptions)}
            />
          )}
          {orphans.length === 0 ? null : (
            <Section
              level={4}
              title="Gone providers and pools"
              description="Their provider or pool was deleted or renamed. Switch them off."
              contentSlot={rowsOf(orphans.map((pick) => ({ pick, warning: null })))}
            />
          )}
        </>
      }
    />
  );
}

/**
 * The workspace's runners as one set of switched-on models, grouped by harness: `claude` with the models its workers
 * name, and `agent-core` and `opencode` with every provider's models on the app's `/v1`, each provider asked once for
 * both. `opencode` shows only while a worker in scope offers it, or a pick on it is left to switch off. A switch saves
 * at once, replacing the set.
 *
 * @param props - The workspace, the providers, the pools, and every machine with its workers.
 * @returns The card.
 */
export function RunnersCard({ workspace, providers, pools, machines }: RunnersCardProps) {
  const invalidate = useInvalidate();
  const workers = machines.flatMap((machine) => machine.workers);
  const inScope = workersInScope(workers, new Set(workspace.workers.map((worker) => worker.id)));
  const claudeScope = workers.length === 0 ? ANYTHING : harnessScope(inScope, 'claude');
  const agentScope = workers.length === 0 ? ANYTHING : harnessScope(inScope, 'agent-core');
  const opencodeScope = workers.length === 0 ? ANYTHING : harnessScope(inScope, 'opencode');

  const answers = useQueries({
    queries: providers.map((provider) => ({
      queryKey: PROVIDERS_QUERY_KEYS.test(provider.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        (await request(TestProviderDocument, { id: provider.id }, signal)).testProvider,
      staleTime: Number.POSITIVE_INFINITY,
      enabled: provider.enabled,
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
    mutationFn: (picked: readonly string[]) =>
      request(SetWorkspaceRunnersDocument, {
        workspace: workspace.slug,
        runners: picked.map(pickOf).filter((pick) => pick !== null),
      }),
    onSuccess: () => invalidate(WORKSPACES_QUERY_KEYS.all),
    meta: { success: 'Saved' },
  });
  const saved = workspace.runners.flatMap(({ harness, model, name }) =>
    isHarness(harness) ? [{ key: pickKey({ harness, model }), name }] : [],
  );
  const namesByKey = new Map(saved.map(({ key, name }) => [key, name]));
  const savedKeys = saved.map(({ key }) => key).sort();
  // While a save is on its way, its set is drawn, so the switch pressed shows where it is going.
  const picked = save.isPending ? save.variables : savedKeys;

  /**
   * One group's rows, each switch saving the set with its model added or taken off.
   *
   * @param options - The group's options.
   * @returns The rows.
   */
  const rowsOf = (options: readonly Option[]) => (
    <OptionRows
      options={options}
      picked={picked}
      namesByKey={namesByKey}
      isSaving={save.isPending}
      onToggle={(key, isPicked) => save.mutate(toggled(savedKeys, key, isPicked))}
    />
  );

  const picks = picked.map(pickOf).filter((pick) => pick !== null);
  const claudePicks = picks.filter((pick) => pick.harness === 'claude');
  const agentPicks = picks.filter((pick) => pick.harness === 'agent-core');
  const opencodePicks = picks.filter((pick) => pick.harness === 'opencode');
  const claudeOptions = optionsOf(
    claudeScope.isOffered ? claudeModelsOf(claudeScope) : [],
    'claude',
    claudePicks,
    NOT_OFFERED,
  );
  return (
    <CardLayout
      level={2}
      title="Models"
      description={`What its tasks run on. Each one switched on is a runner, an agent run_agent on /mcp names as ${workspace.slug}/<runner>.`}
      contentSlot={
        <>
          <Section
            level={3}
            title="claude"
            description="Claude Code in its terminal, on the plan its machine is signed in to."
            contentSlot={
              claudeOptions.length === 0 ? (
                <EmptyState
                  compact
                  title="No picked worker offers Claude Code."
                  actionSlot={
                    <Button
                      variant="outline"
                      size="sm"
                      linkSlot={<Link to="/settings/machines" />}
                      content="Machines"
                    />
                  }
                />
              ) : (
                rowsOf(claudeOptions)
              )
            }
          />
          <RouterModelSection
            harness="agent-core"
            about="Our loop, calling the model through the app’s /v1."
            scope={agentScope}
            providers={providers}
            pools={pools}
            modelsOf={modelsOf}
            picks={agentPicks}
            rowsOf={rowsOf}
          />
          {opencodeScope.isOffered || opencodePicks.length > 0 ? (
            <RouterModelSection
              harness="opencode"
              about="opencode on its worker, calling the model through the app’s /v1."
              scope={opencodeScope}
              providers={providers}
              pools={pools}
              modelsOf={modelsOf}
              picks={opencodePicks}
              rowsOf={rowsOf}
            />
          ) : null}
        </>
      }
    />
  );
}
