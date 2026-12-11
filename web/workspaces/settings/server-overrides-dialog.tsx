import { useMutation } from '@tanstack/react-query';
import {
  SetWorkspaceServerEnvDocument,
  SetWorkspaceServerHeadersDocument,
  SetWorkspaceServerOverridesDocument,
  type WorkspaceServerOverridesQuery,
} from '@/__generated__/graphql';
import { InputField, TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { formWrapperSlot } from '@/components/form-wrapper';
import { KeyValueRowsField } from '@/components/key-value-rows-field';
import { Button } from '@/components/ui/button';
import { request } from '@/lib/gql';
import { httpUrlError } from '@/lib/http-url';
import { useInvalidate } from '@/lib/invalidate';
import type { KeyValueRow } from '@/lib/key-value';
import { SECRETS_WORDS, secretsError } from '@/servers/secret-rows';
import {
  argsFromText,
  type SecretEntry,
  type ServerKindValue,
  secretEntriesFrom,
  storedSecretsError,
  storedSecretsOf,
  textFromArgs,
} from '@/servers/server-draft';
import { StoredSecretsField } from '@/servers/stored-secrets-field';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';

/** A workspace's link to a server, with its overrides, as the servers card reads it. */
export type LinkOverrides = WorkspaceServerOverridesQuery['workspaceServers'][number];

/** The server whose overrides are edited. */
export interface OverriddenServer {
  id: string;
  name: string;
  kind: ServerKindValue;
}

/** What the overrides dialog is given. */
export interface ServerOverridesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  server: OverriddenServer;
  /** The link's overrides as stored. */
  link: LinkOverrides;
}

/** What one save sends: the plain overrides, and the secrets when any changed. */
interface OverridesSave {
  args: string[] | null;
  url: string | null;
  secrets: SecretEntry[] | null;
}

/**
 * Saves a link's plain overrides, then its secrets when any changed.
 *
 * @param link - The workspace and the server.
 * @param kind - The server's kind, which says whether the secrets are headers or env.
 * @param save - What to write.
 * @returns Settles once both are written.
 */
async function saveOverrides(
  link: { workspaceId: string; serverId: string },
  kind: ServerKindValue,
  { args, url, secrets }: OverridesSave,
) {
  await request(SetWorkspaceServerOverridesDocument, { ...link, args, url });
  if (secrets === null) {
    return;
  }
  if (kind === 'url') {
    await request(SetWorkspaceServerHeadersDocument, { ...link, headers: secrets });
  } else {
    await request(SetWorkspaceServerEnvDocument, { ...link, env: secrets });
  }
}

/**
 * Edits what one workspace runs a server with in place of the server's own config: its url or arguments, and headers
 * or variables set over the server's. A workspace with any override runs an instance of its own.
 *
 * @param props - The workspace, the server and its link's overrides.
 * @returns The dialog.
 */
export function ServerOverridesDialog({ open, onOpenChange, workspaceId, server, link }: ServerOverridesDialogProps) {
  const invalidate = useInvalidate();
  const words = SECRETS_WORDS[server.kind];
  const names = server.kind === 'url' ? link.headerNames : link.envNames;
  const save = useMutation({
    mutationFn: (values: OverridesSave) => saveOverrides({ workspaceId, serverId: server.id }, server.kind, values),
    meta: { success: 'Saved' },
    onSuccess: () => {
      void invalidate(WORKSPACES_QUERY_KEYS.all);
      onOpenChange(false);
    },
  });
  const form = useAppForm({
    defaultValues: {
      url: link.url ?? '',
      argsText: link.args == null ? '' : textFromArgs(link.args),
      stored: storedSecretsOf(names),
      secrets: [] as KeyValueRow[],
    },
    onSubmit: ({ value }) => {
      const url = value.url.trim();
      const args = argsFromText(value.argsText);
      return save.mutateAsync({
        url: server.kind === 'url' && url !== '' ? url : null,
        args: server.kind === 'command' && args.length > 0 ? args : null,
        secrets: secretEntriesFrom(value.stored, value.secrets),
      });
    },
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`Overrides of ${server.name}`}
      description="What this workspace runs the server with instead of its own config. With any override, the workspace gets an instance of its own; other workspaces keep the server's."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={formWrapperSlot(form)}
      contentSlot={
        <>
          {server.kind === 'url' ? (
            <InputField
              form={form}
              name="url"
              label="URL"
              placeholder="The server's URL"
              description="Left empty, the server's URL is used."
              validators={{ onChange: ({ value }) => (value.trim() === '' ? undefined : httpUrlError(value)) }}
            />
          ) : (
            <TextareaField
              form={form}
              name="argsText"
              label="Arguments"
              description="One per line, in place of the server's. Left empty, the server's arguments are used."
              rows={3}
              className="font-mono"
            />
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
            description={`Set over the server's ${words.many}: a name the server also sets takes this value. Sealed when saved and never shown again.`}
            keyLabel={words.key}
            valueLabel="Value"
            addLabel={words.add}
            removeLabel={`Remove ${words.one}`}
            emptyTitle={names.length > 0 ? `No more ${words.one}s.` : `No ${words.many}.`}
            masked
            validators={{
              onChangeListenTo: ['stored'],
              onChange: ({ value, fieldApi }) =>
                secretsError(value, fieldApi.form.getFieldValue('stored'), server.kind),
            }}
          />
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
