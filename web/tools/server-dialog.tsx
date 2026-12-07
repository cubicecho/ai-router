import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type EditServerInput,
  type McpServerFieldsFragment,
  McpUpdateServerDocument,
} from '@/__generated__/mcp-router';
import { InputField, PasswordField, TextareaField, useAppForm } from '@/components/app-form';
import { Collapsible } from '@/components/collapsible';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { MS_PER_SECOND } from '@/consts';
import { request } from '@/lib/gql';
import { httpUrlError } from '@/lib/http-url';
import { stringRecordOf } from '@/lib/json';
import { type KeyValueRow, recordToRows, rowsToRecord } from '@/lib/key-value';
import { KeyValueRowsField } from './key-value-rows-field';
import { argsFromLines, envMetaOf, headersError, STDIO, STREAMABLE_HTTP, serverMcpPath, transportOf } from './shapes';

/** What the edit form holds. */
interface ServerFormValues {
  displayName: string;
  description: string;
  /** Seconds idle before a program is stopped; blank for mcp-router's default. */
  idleSeconds: string;
  command: string;
  args: string;
  cwd: string;
  env: KeyValueRow[];
  url: string;
  headers: KeyValueRow[];
  oauthClientId: string;
  /** Blank keeps a stored secret. */
  oauthClientSecret: string;
}

/** What the server dialog is given. */
export interface ServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: McpServerFieldsFragment;
  /** Its sign-in, for a remote one: whether it has an OAuth client typed in. */
  oauth: { clientId: string | null; hasClientSecret: boolean } | null;
}

/**
 * Checks seconds typed for a timeout.
 *
 * @param text - The text; blank is the default.
 * @returns What is wrong with it, or undefined.
 */
function secondsError(text: string): string | undefined {
  const value = Number(text.trim());
  return text.trim() === '' || (Number.isInteger(value) && value > 0) ? undefined : 'A whole number of seconds.';
}

/**
 * What the OAuth client fields ask mcp-router to change.
 *
 * @param clientId - The typed client id; blank means none.
 * @param clientSecret - The typed secret; blank keeps a stored one.
 * @param current - The stored client id, if any.
 * @returns A client, `null` to remove the stored one, or undefined to leave it alone.
 */
function oauthClientChange(
  clientId: string,
  clientSecret: string,
  current: string | null,
): EditServerInput['oauthClient'] | undefined {
  const id = clientId.trim();
  const secret = clientSecret.trim();
  if (id === '') {
    return current === null ? undefined : null;
  }
  if (id === current && secret === '') {
    return undefined;
  }
  return { clientId: id, ...(secret === '' ? {} : { clientSecret: secret }) };
}

/**
 * Edits a server: what it is called, how it is run or reached, its env vars or headers, and an OAuth client for a
 * remote one. Its name is fixed once it exists. A change to how it runs restarts it.
 */
export function ServerDialog({ open, onOpenChange, server, oauth }: ServerDialogProps) {
  const queryClient = useQueryClient();
  const transport = transportOf(server.transport);
  const hasSecret = Object.values(envMetaOf(server.envMeta)).some((meta) => meta.isSecret === true);
  const save = useMutation({
    mutationFn: (input: EditServerInput) =>
      request('mcp-router', McpUpdateServerDocument, { name: server.name, input }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-router', 'servers'] });
      onOpenChange(false);
    },
  });
  const defaultValues: ServerFormValues = {
    displayName: server.displayName ?? '',
    description: server.description ?? '',
    idleSeconds: server.idleTimeoutMs === null ? '' : String(Math.round(server.idleTimeoutMs / MS_PER_SECOND)),
    command: transport.type === STDIO ? transport.command : '',
    args: transport.type === STDIO ? transport.args.join('\n') : '',
    cwd: transport.type === STDIO ? (transport.cwd ?? '') : '',
    env: recordToRows(stringRecordOf(server.env)),
    url: transport.type === STREAMABLE_HTTP ? transport.url : '',
    headers: recordToRows(transport.type === STREAMABLE_HTTP ? transport.headers : {}),
    oauthClientId: oauth?.clientId ?? '',
    oauthClientSecret: '',
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const named = {
        displayName: value.displayName.trim() === '' ? null : value.displayName.trim(),
        description: value.description.trim() === '' ? null : value.description.trim(),
      };
      if (transport.type === STDIO) {
        const cwd = value.cwd.trim();
        return save.mutateAsync({
          ...named,
          idleTimeoutMs: value.idleSeconds.trim() === '' ? null : Number(value.idleSeconds) * MS_PER_SECOND,
          transport: {
            type: STDIO,
            command: value.command.trim(),
            args: argsFromLines(value.args),
            ...(cwd === '' ? {} : { cwd }),
          },
          env: rowsToRecord(value.env),
        });
      }
      const oauthClient = oauthClientChange(value.oauthClientId, value.oauthClientSecret, oauth?.clientId ?? null);
      return save.mutateAsync({
        ...named,
        transport: { type: STREAMABLE_HTTP, url: value.url.trim(), headers: rowsToRecord(value.headers) },
        ...(oauthClient === undefined ? {} : { oauthClient }),
      });
    },
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`Edit ${server.name}`}
      description={`Its name, and its endpoint ${serverMcpPath(server.name)}, are fixed. Changing how it runs restarts it.`}
      size="lg"
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={(parts, { className }) => (
        <form.AppForm>
          <FormElement onSubmit={() => form.handleSubmit()} className={className}>
            {parts}
          </FormElement>
        </form.AppForm>
      )}
      contentSlot={
        <>
          <InputField
            form={form}
            name="displayName"
            label="Display name"
            description={`What people see. Left blank, it shows as ${server.name}.`}
          />
          <TextareaField form={form} name="description" label="Description" rows={2} />
          {transport.type === STDIO ? (
            <>
              <InputField
                form={form}
                name="command"
                label="Command"
                required
                validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name the program.' : undefined) }}
              />
              <TextareaField
                form={form}
                name="args"
                label="Arguments"
                description="One per line."
                rows={3}
                className="font-mono"
              />
              <InputField
                form={form}
                name="cwd"
                label="Working folder"
                description="Left blank, its install folder."
                placeholder="/absolute/path"
              />
              <KeyValueRowsField
                form={form}
                name="env"
                label="Environment"
                description="Env vars it is started with."
                keyLabel="Variable"
                valueLabel="Value"
                addLabel="Add variable"
                removeLabel="Remove variable"
                masked={hasSecret}
              />
              <InputField
                form={form}
                name="idleSeconds"
                label="Stop when idle for"
                description="Seconds without a call before mcp-router stops it. Left blank, mcp-router's default."
                inputMode="numeric"
                validators={{ onChange: ({ value }) => secondsError(value) }}
              />
            </>
          ) : (
            <>
              <InputField
                form={form}
                name="url"
                label="URL"
                description="Moving it to another address signs it out."
                required
                validators={{ onChange: ({ value }) => httpUrlError(value) }}
              />
              <KeyValueRowsField
                form={form}
                name="headers"
                label="Headers"
                description="Sent with every request, such as Authorization."
                keyLabel="Name"
                valueLabel="Value"
                addLabel="Add header"
                removeLabel="Remove header"
                emptyTitle="No headers."
                masked
                validators={{ onChange: ({ value }) => headersError(value) }}
              />
              <Collapsible
                title="OAuth client"
                description="Only for a server whose login needs a client set up in advance. Changing it signs it out."
                defaultOpen={oauth?.clientId !== null && oauth?.clientId !== undefined}
                contentClassName="flex flex-col gap-4 pt-2"
                contentSlot={
                  <>
                    <InputField form={form} name="oauthClientId" label="Client ID" autoComplete="off" />
                    <PasswordField
                      form={form}
                      name="oauthClientSecret"
                      label="Client secret"
                      autoComplete="new-password"
                      placeholder={oauth?.hasClientSecret === true ? 'Stored. Leave blank to keep it.' : 'None'}
                    />
                  </>
                }
              />
            </>
          )}
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton isEdit requireChanges />
        </>
      )}
    />
  );
}
