import { useStore } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import {
  type McpServerFieldsFragment,
  McpServersDocument,
  type McpWorkspaceFieldsFragment,
} from '@/__generated__/mcp-router';
import { InputField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { Collapsible } from '@/components/collapsible';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { FormField } from '@/components/form-field';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { Switch } from '@/components/ui/switch';
import { request } from '@/lib/gql';
import { type KeyValueRow, recordToRows, rowsToRecord } from '@/lib/key-value';
import { KeyValueRowsField } from './key-value-rows-field';
import {
  argsFromLines,
  describeTransport,
  headersError,
  httpUrlError,
  nameError,
  STDIO,
  STREAMABLE_HTTP,
  slugify,
  stringRecordOf,
  stringsOf,
  transportOf,
  workspaceMcpPath,
} from './shapes';
import { useSaveWorkspace } from './workspace-save';

/** The most servers the dialog lists to choose from: what mcp-router's cost bound allows beside their live state. */
const SERVER_LIMIT = 200;

/**
 * One server's place in the workspace while editing: whether it is in, and its overrides as typed. A list of these
 * rather than a record by id, so the form's paths stay plain.
 */
interface MemberDraft {
  serverId: string;
  included: boolean;
  /** The member's own switch, set on the workspace's page; carried through untouched. */
  enabled: boolean;
  env: KeyValueRow[];
  args: string;
  url: string;
  headers: KeyValueRow[];
}

/** What the workspace form holds. */
interface WorkspaceFormValues {
  name: string;
  slug: string;
  description: string;
  enabled: boolean;
  members: MemberDraft[];
}

/**
 * Starts a draft for a server: the stored member's overrides, or none.
 *
 * @param serverId - The server.
 * @param member - Its member in the workspace, if it is one.
 * @returns The draft.
 */
function draftOf(serverId: string, member: McpWorkspaceFieldsFragment['members'][number] | undefined): MemberDraft {
  return {
    serverId,
    included: member !== undefined,
    enabled: member?.enabled ?? true,
    env: recordToRows(stringRecordOf(member?.env)),
    args: stringsOf(member?.args).join('\n'),
    url: member?.url ?? '',
    headers: recordToRows(stringRecordOf(member?.headers)),
  };
}

/**
 * Builds the members to save from the drafts: only the overrides each server's transport takes, and none that are
 * empty or the same as the server's own.
 *
 * @param drafts - The drafts.
 * @param servers - The installed servers, by id.
 * @returns One member per included draft whose server is still installed.
 */
function membersOf(drafts: readonly MemberDraft[], servers: ReadonlyMap<string, McpServerFieldsFragment>) {
  return drafts.flatMap((draft) => {
    const server = servers.get(draft.serverId);
    if (draft.included === false || server === undefined) {
      return [];
    }
    const transport = transportOf(server.transport);
    const base = { serverId: draft.serverId, enabled: draft.enabled };
    if (transport.type === STDIO) {
      const env = rowsToRecord(draft.env);
      const args = argsFromLines(draft.args);
      return [{ ...base, ...(Object.keys(env).length > 0 ? { env } : {}), ...(args.length > 0 ? { args } : {}) }];
    }
    const headers = rowsToRecord(draft.headers);
    const url = draft.url.trim();
    const isOwnUrl = url !== '' && url !== transport.url;
    return [{ ...base, ...(Object.keys(headers).length > 0 ? { headers } : {}), ...(isOwnUrl ? { url } : {}) }];
  });
}

/** What the workspace dialog is given. */
export interface WorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The workspace to edit, or undefined to make one. */
  workspace?: McpWorkspaceFieldsFragment | undefined;
  /** Called with the saved workspace, before the dialog closes. */
  onSaved?: ((workspace: McpWorkspaceFieldsFragment) => void) | undefined;
}

/**
 * Makes a workspace or edits one: its name, its slug (its endpoint), its servers, and what each is run with there.
 * Each server in a workspace runs as an instance of its own, apart from the server's shared one.
 */
export function WorkspaceDialog({ open, onOpenChange, workspace, onSaved }: WorkspaceDialogProps) {
  const isEdit = workspace !== undefined;
  const servers = useQuery({
    queryKey: ['mcp-router', 'servers', 'list'],
    queryFn: () => request('mcp-router', McpServersDocument, { limit: SERVER_LIMIT }),
    enabled: open,
  });
  const serverRows = servers.data?.servers ?? [];
  const serversById = new Map(serverRows.map((server) => [server.id, server]));
  const save = useSaveWorkspace((saved) => {
    onSaved?.(saved);
    onOpenChange(false);
  });
  const defaultValues: WorkspaceFormValues = {
    name: workspace?.name ?? '',
    slug: workspace?.slug ?? '',
    description: workspace?.description ?? '',
    enabled: workspace?.enabled ?? true,
    members: (workspace?.members ?? []).map((member) => draftOf(member.serverId, member)),
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const slug = value.slug.trim();
      const description = value.description.trim();
      // Until the servers are known the members can't be rebuilt, so the workspace keeps the ones it has.
      const members =
        servers.data === undefined
          ? (workspace?.members ?? []).map((member) => draftOf(member.serverId, member))
          : value.members;
      return save.mutateAsync({
        ...(isEdit ? { id: workspace.id } : {}),
        name: value.name.trim(),
        ...(slug === '' ? {} : { slug }),
        description: description === '' ? null : description,
        enabled: value.enabled,
        members: membersOf(members, serversById),
      });
    },
  });
  const members = useStore(form.store, (state) => state.values.members);
  const typedName = useStore(form.store, (state) => state.values.name);
  const typedSlug = useStore(form.store, (state) => state.values.slug.trim());
  const slug = typedSlug === '' ? slugify(typedName) : typedSlug;

  const include = (server: McpServerFieldsFragment, on: boolean) => {
    const index = members.findIndex((draft) => draft.serverId === server.id);
    if (index === -1) {
      const transport = transportOf(server.transport);
      // A remote member's URL starts as the server's own, so scoping it to a path is editing its tail.
      form.pushFieldValue('members', {
        ...draftOf(server.id, undefined),
        included: on,
        url: transport.type === STREAMABLE_HTTP ? transport.url : '',
      });
      return;
    }
    form.setFieldValue(`members[${index}].included`, on);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${workspace.name}` : 'New workspace'}
      description="A workspace serves the servers you choose at an endpoint of its own, each with what it is run with there."
      size="lg"
      hasUnsavedChanges={() => form.state.isDefaultValue === false}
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
            name="name"
            label="Name"
            required
            validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Name it.' : undefined) }}
          />
          <InputField
            form={form}
            name="slug"
            label="Slug"
            placeholder={slugify(typedName)}
            description={
              slug === ''
                ? 'Its endpoint is /mcp/w/<slug>. Left blank, it follows the name.'
                : `Its endpoint is ${workspaceMcpPath(slug)}.${isEdit && slug !== workspace.slug ? ' Changing it moves the endpoint.' : ''}`
            }
            validators={{ onChange: ({ value }) => (value.trim() === '' ? undefined : nameError(value.trim())) }}
          />
          <TextareaField form={form} name="description" label="Description" rows={2} />
          <SwitchField
            form={form}
            name="enabled"
            label="Takes calls"
            description="Off, its endpoint answers 404 and it is kept as it is."
          />
          <FormField
            asGroup
            label="Servers"
            description="Each one chosen runs here as an instance of its own, with what you set for it."
            controlSlot={
              <>
                <LoadState
                  compact
                  query={servers}
                  what="the servers"
                  count={serverRows.length}
                  emptySlot={<EmptyState compact title="No servers installed yet." />}
                />
                <List
                  label="Servers to choose from"
                  contentSlot={serverRows.map((server) => {
                    const index = members.findIndex((draft) => draft.serverId === server.id);
                    const draft = members[index];
                    const isIncluded = draft?.included === true;
                    const transport = transportOf(server.transport);
                    return (
                      <ListItem
                        key={server.id}
                        leadingSlot={
                          <Switch
                            checked={isIncluded}
                            onCheckedChange={(on) => include(server, on)}
                            aria-label={`Include ${server.name}`}
                          />
                        }
                        title={server.displayName ?? server.name}
                        description={
                          isIncluded ? (
                            <Collapsible
                              title="What it runs with here"
                              contentClassName="flex flex-col gap-4 pt-2"
                              contentSlot={
                                transport.type === STDIO ? (
                                  <>
                                    <KeyValueRowsField
                                      form={form}
                                      name={`members[${index}].env`}
                                      label="Env vars"
                                      description="Laid over the server's own; these win."
                                      keyLabel="Variable"
                                      valueLabel="Value"
                                      addLabel="Add variable"
                                      removeLabel="Remove variable"
                                    />
                                    <TextareaField
                                      form={form}
                                      name={`members[${index}].args`}
                                      label="Arguments"
                                      description="One per line. Set, they replace the server's own."
                                      rows={3}
                                      className="font-mono"
                                    />
                                  </>
                                ) : (
                                  <>
                                    <InputField
                                      form={form}
                                      name={`members[${index}].url`}
                                      label="URL"
                                      description="Replaces the server's own here, such as with a path that scopes it."
                                      validators={{
                                        onChange: ({ value }) =>
                                          value.trim() === '' ? undefined : httpUrlError(value),
                                      }}
                                    />
                                    <KeyValueRowsField
                                      form={form}
                                      name={`members[${index}].headers`}
                                      label="Headers"
                                      description="Laid over the server's own; these win."
                                      keyLabel="Name"
                                      valueLabel="Value"
                                      addLabel="Add header"
                                      removeLabel="Remove header"
                                      masked
                                      validators={{ onChange: ({ value }) => headersError(value) }}
                                    />
                                  </>
                                )
                              }
                            />
                          ) : undefined
                        }
                        meta={
                          <>
                            {isIncluded && draft?.enabled === false ? <Badge variant="outline">Off here</Badge> : null}
                            <Badge variant="secondary">{describeTransport(transport)}</Badge>
                          </>
                        }
                      />
                    );
                  })}
                />
              </>
            }
          />
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton isEdit={isEdit} createLabel="Create workspace" />
        </>
      )}
    />
  );
}
