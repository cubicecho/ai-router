import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ClearDefaultRunnerDocument,
  CreateSpaceRunnerDocument,
  DeleteSpaceRunnerDocument,
  UpdateSpaceRunnerDocument,
} from '@/__generated__/graphql';
import { InputField, SelectField, SwitchField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { formWrapperSlot } from '@/components/form-wrapper';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { SPACES_QUERY_KEYS } from '@/spaces/query-keys';
import {
  CLAUDE_MODELS,
  HARNESSES,
  type HarnessValue,
  placementOf,
  placementValueOf,
  type RunnerPlacement,
  runnerModelError,
  spaceModelName,
} from '@/spaces/settings/runner-draft';
import type { SettingsChoices, SettingsRunner, SettingsSpace } from '@/spaces/settings/types';

/** What the runners card is given. */
export interface RunnersCardProps {
  space: SettingsSpace;
  providers: SettingsChoices['providers'];
  machines: SettingsChoices['machines'];
}

/** A runner as it is saved. */
interface RunnerValues extends RunnerPlacement {
  name: string;
  harness: HarnessValue;
  model: string;
  isDefault: boolean;
}

/** The harnesses, as the select offers them. */
const HARNESS_OPTIONS = [
  { value: 'agent-core', label: 'agent-core: our loop, on the space’s models' },
  { value: 'claude', label: 'claude: Claude Code in its terminal, on your plan' },
];

/**
 * Reads the harness select.
 *
 * @param value - What it holds.
 * @returns The harness.
 */
function harnessOf(value: string): HarnessValue {
  return (HARNESSES as readonly string[]).includes(value) ? (value as HarnessValue) : 'agent-core';
}

/**
 * Makes one runner the space's default. The space may have one default at a time, so the old one is cleared first.
 *
 * @param spaceId - The space.
 * @param runnerId - The runner.
 * @returns Settles once it is the default.
 */
async function makeDefault(spaceId: string, runnerId: string): Promise<void> {
  await request(ClearDefaultRunnerDocument, { spaceId });
  await request(UpdateSpaceRunnerDocument, { id: runnerId, set: { isDefault: true } });
}

/**
 * Saves a runner. One that becomes the default is saved without it first, so a refused save leaves the old default.
 *
 * @param spaceId - The space.
 * @param runner - The runner edited, or null for a new one.
 * @param values - What was typed.
 * @returns Settles once it is saved.
 */
async function saveRunner(spaceId: string, runner: SettingsRunner | null, values: RunnerValues): Promise<void> {
  const isBecomingDefault = values.isDefault && runner?.isDefault !== true;
  const set = { ...values, isDefault: isBecomingDefault ? false : values.isDefault };
  let id: string;
  if (runner === null) {
    id = (await request(CreateSpaceRunnerDocument, { values: { ...set, spaceId } })).createSpaceRunner.id;
  } else {
    const { updateSpaceRunner } = await request(UpdateSpaceRunnerDocument, { id: runner.id, set });
    if (updateSpaceRunner === null) {
      throw new Error('That runner is gone. Someone may have deleted it.');
    }
    id = updateSpaceRunner.id;
  }
  if (isBecomingDefault) {
    await makeDefault(spaceId, id);
  }
}

/** What the runner dialog is given. */
interface RunnerDialogProps extends RunnersCardProps {
  /** The runner to edit, or null to add one. */
  runner: SettingsRunner | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Adds or edits a runner: its name, harness and model, where it runs, and whether it is the default.
 *
 * @param props - The space, what it can pick from, the runner, and the close.
 * @returns The dialog.
 */
function RunnerDialog({ space, providers, machines, runner, onOpenChange }: RunnerDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = runner !== null;
  const spaceModels = space.models.map((row) =>
    spaceModelName(providers.find((provider) => provider.id === row.providerId)?.name ?? '?', row.model),
  );
  const save = useMutation({
    mutationFn: (values: RunnerValues) => saveRunner(space.id, runner, values),
    onSuccess: () => {
      void invalidate(SPACES_QUERY_KEYS.all);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: runner?.name ?? '',
      harness: runner?.harness ?? 'agent-core',
      model: runner?.model ?? '',
      placement: runner === null ? null : placementValueOf(runner),
      // The first runner is the default, since a task needs one when none is picked.
      isDefault: runner?.isDefault ?? space.runners.length === 0,
    },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        harness: harnessOf(value.harness),
        model: value.model,
        isDefault: value.isDefault,
        ...placementOf(value.placement),
      }),
  });
  const placements = [
    ...machines.flatMap((machine) =>
      machine.workers.map((worker) => ({ value: `worker:${worker.id}`, label: worker.name, group: 'One worker' })),
    ),
    ...machines.map((machine) => ({
      value: `machine:${machine.id}`,
      label: machine.name,
      group: 'One machine’s workers',
    })),
  ];
  return (
    <DialogLayout
      open
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${runner.name}` : 'New runner'}
      description="A way the space's tasks run: a harness and a model. Apps can also call it by name on the space's /v1."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            placeholder="claude-opus"
            description="What the runner picker and an app's model name call it."
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name the runner.' : undefined) }}
          />
          <SelectField
            form={form}
            name="harness"
            label="Harness"
            options={HARNESS_OPTIONS}
            listeners={{ onChange: () => form.setFieldValue('model', '') }}
          />
          <form.Subscribe selector={(state) => state.values.harness}>
            {(harnessValue) => {
              const harness = harnessOf(harnessValue);
              const options =
                harness === 'claude'
                  ? CLAUDE_MODELS.map((model) => ({ value: model, label: model }))
                  : spaceModels.map((model) => ({ value: model, label: model, className: 'font-mono' }));
              return (
                <SelectField
                  key={harness}
                  form={form}
                  name="model"
                  label="Model"
                  required
                  options={options}
                  placeholder={options.length === 0 ? 'The space has no models yet' : 'Pick a model'}
                  description={
                    harness === 'claude'
                      ? 'Passed to Claude Code as --model.'
                      : 'One of the space’s models. Add more under Models.'
                  }
                  validators={{
                    onChangeListenTo: ['harness'],
                    onChange: ({ value, fieldApi }) =>
                      runnerModelError(harnessOf(fieldApi.form.getFieldValue('harness')), value, spaceModels),
                  }}
                />
              );
            }}
          </form.Subscribe>
          <SelectField
            form={form}
            name="placement"
            label="Runs on"
            clearable
            emptyLabel="Any worker that serves the space"
            options={placements}
            description="Tie it to one worker or one machine, such as the one signed in to Claude Code."
          />
          <SwitchField
            form={form}
            name="isDefault"
            label="Default runner"
            description="A task started with no runner picked gets this one."
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton isEdit={isEdit} requireChanges={isEdit} createLabel="Add runner" />
        </>
      )}
    />
  );
}

/** Which dialog is open: none, a new runner, or one runner. */
type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; runner: SettingsRunner };

/**
 * The space's runners, with Add, Edit, Make default and Delete.
 *
 * @param props - The space and what a runner can pick from.
 * @returns The card, and the dialog while it is open.
 */
export function RunnersCard(props: RunnersCardProps) {
  const { space, machines } = props;
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const setDefault = useMutation({
    mutationFn: (runnerId: string) => makeDefault(space.id, runnerId),
    onSettled: () => void invalidate(SPACES_QUERY_KEYS.all),
  });
  const remove = useMutation({
    mutationFn: (id: string) => request(DeleteSpaceRunnerDocument, { id }),
    onSuccess: () => void invalidate(SPACES_QUERY_KEYS.all),
  });
  const placeOf = (runner: SettingsRunner): string | null => {
    if (runner.workerId !== null) {
      const worker = machines.flatMap((machine) => machine.workers).find((row) => row.id === runner.workerId);
      return `Only on ${worker?.name ?? 'a worker'}`;
    }
    if (runner.machineId !== null) {
      return `Only on ${machines.find((machine) => machine.id === runner.machineId)?.name ?? 'a machine'}`;
    }
    return null;
  };
  return (
    <>
      <CardLayout
        level={2}
        title="Runners"
        description="How its tasks run. A worker takes a task when it offers the runner's harness and model."
        actionSlot={
          <Button
            variant="info"
            size="sm"
            iconSlot={<Plus />}
            onClick={() => setEditing({ kind: 'new' })}
            content="Add runner"
          />
        }
        emptySlot={<EmptyState compact title="No runners yet. Add one so tasks can start." />}
        contentSlot={
          space.runners.length === 0 ? null : (
            <List
              label="Runners"
              contentSlot={space.runners.map((runner) => (
                <ListItem
                  key={runner.id}
                  title={runner.name}
                  titleClassName="font-mono"
                  meta={runner.isDefault ? <Badge variant="info-soft">Default</Badge> : undefined}
                  description={joinStats(runner.harness, runner.model, placeOf(runner))}
                  actionSlot={
                    <>
                      {runner.isDefault ? null : (
                        <Button
                          variant="outline"
                          size="sm"
                          loading={setDefault.isPending && setDefault.variables === runner.id}
                          onClick={() => setDefault.mutate(runner.id)}
                          content="Make default"
                        />
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setEditing({ kind: 'edit', runner })}
                        content="Edit"
                      />
                      <ConfirmButton
                        size="sm"
                        title={`Delete ${runner.name}?`}
                        description="Its tasks keep their history but no longer name a runner, and new tasks cannot pick it."
                        loading={remove.isPending && remove.variables === runner.id}
                        onConfirm={() => remove.mutate(runner.id)}
                        content="Delete"
                      />
                    </>
                  }
                />
              ))}
            />
          )
        }
      />
      {editing.kind === 'none' ? null : (
        <RunnerDialog
          {...props}
          runner={editing.kind === 'edit' ? editing.runner : null}
          onOpenChange={(open) => {
            if (!open) {
              setEditing({ kind: 'none' });
            }
          }}
        />
      )}
    </>
  );
}
