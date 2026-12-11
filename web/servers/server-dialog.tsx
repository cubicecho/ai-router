import { useMutation } from '@tanstack/react-query';
import {
  CreateServerDocument,
  type ServerFieldsFragment,
  SetServerEnvDocument,
  SetServerHeadersDocument,
  UpdateServerDocument,
} from '@/__generated__/graphql';
import { InputField, SelectField, TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { KeyValueRowsField } from '@/components/key-value-rows-field';
import { Button } from '@/components/ui/button';
import { request } from '@/lib/gql';
import { headersError } from '@/lib/http-headers';
import { httpUrlError } from '@/lib/http-url';
import { useInvalidate } from '@/lib/invalidate';
import { duplicateKeys, type KeyValueRow } from '@/lib/key-value';
import { NAME_HINT, nameError } from '@/providers/names';
import { PasteServerConfig } from '@/servers/paste-server-config';
import type { PastedServer } from '@/servers/pasted-config';
import { SERVERS_QUERY_KEYS } from '@/servers/query-keys';
import {
  addedTwiceError,
  missingValueError,
  type SecretEntry,
  type ServerIsolationValue,
  type ServerKindValue,
  type ServerValues,
  type StoredSecret,
  secretEntriesFrom,
  serverValuesOf,
  storedSecretsError,
  storedSecretsOf,
  textFromArgs,
} from '@/servers/server-draft';
import { StoredSecretsField } from '@/servers/stored-secrets-field';

/** What the server dialog is given. */
export interface ServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The server to edit, or null to add one. */
  server: ServerFieldsFragment | null;
}

/** What one save sends: the row, and the secrets when any changed. */
interface ServerSave {
  values: ServerValues;
  secrets: SecretEntry[] | null;
}

/** The kinds, as the select offers them. */
const KIND_OPTIONS = [
  { value: 'url', label: 'A URL (Streamable HTTP)' },
  { value: 'command', label: 'A command the app runs (stdio)' },
];

/** The isolations, as the select offers them. */
const ISOLATION_OPTIONS = [
  { value: 'none', label: 'Shared: every client uses one instance' },
  { value: 'handle', label: 'Per session: each client opens its own with open_session' },
];

/** What a server's secrets are called, by kind. */
const SECRETS_WORDS = {
  url: { many: 'headers', one: 'header', key: 'Name', add: 'Add header', field: 'Headers', more: 'More headers' },
  command: {
    many: 'environment',
    one: 'variable',
    key: 'Variable',
    add: 'Add variable',
    field: 'Environment',
    more: 'More variables',
  },
} as const satisfies Record<ServerKindValue, Record<string, string>>;

/**
 * Saves a server's row, then writes its secrets when any changed.
 *
 * @param server - The server edited, or null for a new one.
 * @param save - The row and the secrets.
 * @returns Settles once both are written.
 */
async function saveServer(server: ServerFieldsFragment | null, { values, secrets }: ServerSave) {
  let id: string;
  if (server === null) {
    id = (await request(CreateServerDocument, { values })).createServer.id;
  } else {
    const { updateServer } = await request(UpdateServerDocument, { id: server.id, set: values });
    if (updateServer === null) {
      throw new Error('That MCP server is gone. Someone may have deleted it.');
    }
    id = updateServer.id;
  }
  if (secrets === null) {
    return;
  }
  if (values.kind === 'url') {
    await request(SetServerHeadersDocument, { id, headers: secrets });
  } else {
    await request(SetServerEnvDocument, { id, env: secrets });
  }
}

/**
 * The names a server has set for a kind.
 *
 * @param server - The server, or null for a new one.
 * @param kind - The kind.
 * @returns Its header names for a URL, its variable names for a command.
 */
function namesOf(server: ServerFieldsFragment | null, kind: ServerKindValue): string[] {
  if (server === null) {
    return [];
  }
  return kind === 'url' ? server.headerNames : server.envNames;
}

/**
 * Checks the rows added.
 *
 * @param rows - The rows typed.
 * @param stored - The names stored already.
 * @param kind - The server's kind.
 * @returns What is wrong with the first bad row, or undefined.
 */
function secretsError(
  rows: readonly KeyValueRow[],
  stored: readonly StoredSecret[],
  kind: ServerKindValue,
): string | undefined {
  const words = SECRETS_WORDS[kind];
  const twice = addedTwiceError(rows, stored, words.one);
  if (twice !== undefined) {
    return twice;
  }
  if (kind === 'url') {
    const error = headersError(rows);
    if (error !== undefined) {
      return error;
    }
  } else if (duplicateKeys(rows).length > 0) {
    return 'Each variable may be set once.';
  }
  return missingValueError(rows, words.one);
}

/** Adds or edits an MCP server: a URL with headers, or a command with arguments and an environment. */
export function ServerDialog({ open, onOpenChange, server }: ServerDialogProps) {
  const invalidate = useInvalidate();
  const isEdit = server !== null;
  const initialKind: ServerKindValue = server?.kind === 'command' ? 'command' : 'url';
  const save = useMutation({
    mutationFn: (values: ServerSave) => saveServer(server, values),
    meta: { success: 'Saved' },
    onSuccess: () => {
      void invalidate(SERVERS_QUERY_KEYS.all);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: {
      name: server?.name ?? '',
      kind: initialKind as string,
      isolation: (server?.isolation ?? 'none') as string,
      url: server?.url ?? '',
      command: server?.command ?? '',
      argsText: textFromArgs(server?.args),
      // What is stored, a row each to keep, replace or remove; then the names added.
      stored: storedSecretsOf(namesOf(server, initialKind)),
      secrets: [] as KeyValueRow[],
    },
    onSubmit: ({ value }) => {
      const kind: ServerKindValue = value.kind === 'command' ? 'command' : 'url';
      const isolation: ServerIsolationValue = value.isolation === 'handle' ? 'handle' : 'none';
      return save.mutateAsync({
        values: serverValuesOf({ ...value, kind, isolation }),
        secrets: secretEntriesFrom(value.stored, value.secrets),
      });
    },
  });
  const fillFromPaste = (pasted: PastedServer) => {
    form.setFieldValue('name', pasted.name);
    form.setFieldValue('kind', pasted.kind);
    form.setFieldValue('url', pasted.url);
    form.setFieldValue('command', pasted.command);
    form.setFieldValue('argsText', pasted.argsText);
    form.setFieldValue('stored', []);
    form.setFieldValue('secrets', pasted.secrets);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={isEdit ? `Edit ${server.name}` : 'New MCP server'}
      description="An MCP server whose tools workspaces can use. The app reaches it; workers never see its config."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          {isEdit ? null : <PasteServerConfig onFill={fillFromPaste} />}
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            description={`${NAME_HINT} Its tools are named <name>__<tool> on a workspace's /mcp.`}
            validators={{ onChange: ({ value }) => nameError(value) }}
          />
          <SelectField
            form={form}
            name="kind"
            label="Reached by"
            options={KIND_OPTIONS}
            listeners={{
              onChange: ({ value }) => {
                const kind: ServerKindValue = value === 'command' ? 'command' : 'url';
                form.setFieldValue('stored', storedSecretsOf(namesOf(server, kind)));
                form.setFieldValue('secrets', []);
              },
            }}
          />
          <form.Subscribe selector={(state) => state.values.kind}>
            {(kindValue) => {
              const kind: ServerKindValue = kindValue === 'command' ? 'command' : 'url';
              const words = SECRETS_WORDS[kind];
              const names = namesOf(server, kind);
              return (
                <>
                  {kind === 'url' ? (
                    <InputField
                      form={form}
                      name="url"
                      label="URL"
                      required
                      placeholder="https://mcp.example.com/mcp"
                      validators={{
                        onChange: ({ value, fieldApi }) =>
                          fieldApi.form.getFieldValue('kind') === 'url' ? httpUrlError(value) : undefined,
                      }}
                    />
                  ) : (
                    <>
                      <InputField
                        form={form}
                        name="command"
                        label="Command"
                        required
                        placeholder="npx"
                        description="Run by the app, on the app's machine, with a short base environment and the variables below."
                        validators={{
                          onChange: ({ value, fieldApi }) =>
                            fieldApi.form.getFieldValue('kind') === 'command' && value.trim() === ''
                              ? 'Name the command to run.'
                              : undefined,
                        }}
                      />
                      <TextareaField
                        form={form}
                        name="argsText"
                        label="Arguments"
                        description="One per line."
                        rows={3}
                        className="font-mono"
                        placeholder={'-y\n@modelcontextprotocol/server-github'}
                      />
                    </>
                  )}
                  {names.length > 0 ? (
                    <StoredSecretsField
                      form={form}
                      name="stored"
                      label={`Stored ${words.many}`}
                      description="Values are sealed and never shown. Replace one to type a new value; the rest stay as they are."
                      what={words.one}
                      validators={{ onChange: ({ value }) => storedSecretsError(value, words.one) }}
                    />
                  ) : null}
                  <KeyValueRowsField
                    form={form}
                    name="secrets"
                    label={names.length > 0 ? words.more : words.field}
                    description="Sealed when saved and never shown again."
                    keyLabel={words.key}
                    valueLabel="Value"
                    addLabel={words.add}
                    removeLabel={`Remove ${words.one}`}
                    emptyTitle={names.length > 0 ? `No more ${words.one}s.` : `No ${words.many}.`}
                    masked
                    validators={{
                      onChangeListenTo: ['kind', 'stored'],
                      onChange: ({ value, fieldApi }) =>
                        secretsError(
                          value,
                          fieldApi.form.getFieldValue('stored'),
                          fieldApi.form.getFieldValue('kind') === 'command' ? 'command' : 'url',
                        ),
                    }}
                  />
                </>
              );
            }}
          </form.Subscribe>
          <SelectField
            form={form}
            name="isolation"
            label="Instances"
            options={ISOLATION_OPTIONS}
            description="Per session suits a server that keeps state per client, such as a browser: its tools take a session_handle, and two sessions never share a page."
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton isEdit={isEdit} requireChanges={isEdit} createLabel="Add MCP server" />
        </>
      )}
    />
  );
}
