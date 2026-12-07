import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  McpCheckServerOAuthDocument,
  McpInstallServerDocument,
  McpRegistriesDocument,
  McpRegistryServersDocument,
} from '@/__generated__/mcp-router';
import { InputField, PasswordField, SelectField, TextareaField, useAppForm } from '@/components/app-form';
import { Collapsible } from '@/components/collapsible';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { FieldRow } from '@/components/field-row';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { RowMeta, rowNameFact } from '@/components/row-meta';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { LoadMoreButton } from '@/components/ui/load-more-button';
import { SearchInput } from '@/components/ui/search-input';
import { SegmentedButton, SegmentedGroup } from '@/components/ui/segmented';
import { TOOLS_LIST_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { httpUrlError } from '@/lib/http-url';
import { type KeyValueRow, rowsToRecord } from '@/lib/key-value';
import { KeyValueRowsField } from './key-value-rows-field';
import {
  argsFromLines,
  defaultSelector,
  headersError,
  nameError,
  type RegistryEntry,
  registryEntryOf,
  STDIO,
  STREAMABLE_HTTP,
  serverMcpPath,
  suggestServerName,
} from './shapes';

/** Where a server comes from: a registry, a package, or added by hand as a program or an HTTP address. */
type InstallFrom = 'registry' | 'npm' | 'pypi' | 'program' | 'http';

/** The ways to add a server, as people read them. */
const FROM: { value: InstallFrom; label: string }[] = [
  { value: 'registry', label: 'From a registry' },
  { value: 'npm', label: 'npm' },
  { value: 'pypi', label: 'PyPI' },
  { value: 'program', label: 'Program' },
  { value: 'http', label: 'HTTP address' },
];

/** The ways that add a server by hand: nothing is installed, so it needs a name. */
const BY_HAND: ReadonlySet<InstallFrom> = new Set(['program', 'http']);

/** A server found on the network, to start the dialog with on "HTTP address". */
export interface FoundServerPrefill {
  /** What mcp-router recognises it by again: its discovery key and its card's name. */
  discovered: { key: string; cardName: string };
  name: string;
  url: string;
  /** Headers it says it needs, each a row with its value left for a person to type. */
  headerNames: readonly string[];
}

/** What the install dialog is given. */
export interface InstallDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens on "HTTP address" with these filled in. Read when the dialog mounts, so key it by what it holds. */
  prefill?: FoundServerPrefill | undefined;
}

/** What the install form holds. */
interface InstallValues {
  from: InstallFrom;
  registry: string;
  packageSelector: string;
  package: string;
  version: string;
  command: string;
  args: string;
  url: string;
  headers: KeyValueRow[];
  oauthClientId: string;
  oauthClientSecret: string;
  name: string;
  env: KeyValueRow[];
}

/**
 * Builds what `installServer` takes from what was typed, for the way chosen.
 *
 * @param value - The form's values.
 * @param serverName - The chosen registry entry's name; read only for a registry install.
 * @param prefill - The server found on the network the dialog was opened for, if any.
 * @returns The input.
 */
function installInput(value: InstallValues, serverName: string, prefill: FoundServerPrefill | undefined) {
  const name = value.name.trim() === '' ? null : value.name.trim();
  const env = rowsToRecord(value.env, { skipEmptyValues: true });
  if (value.from === 'registry') {
    return {
      name,
      source: { type: 'registry', registry: value.registry, serverName },
      packageSelector: value.packageSelector === '' ? null : value.packageSelector,
      env,
    };
  }
  if (value.from === 'npm' || value.from === 'pypi') {
    const version = value.version.trim();
    return {
      name,
      source: { type: value.from, package: value.package.trim(), ...(version === '' ? {} : { version }) },
      env,
    };
  }
  if (value.from === 'program') {
    return {
      name,
      source: { type: 'remote' },
      transport: { type: STDIO, command: value.command.trim(), args: argsFromLines(value.args) },
      env,
    };
  }
  const clientId = value.oauthClientId.trim();
  const clientSecret = value.oauthClientSecret.trim();
  return {
    name,
    source: { type: 'remote' },
    transport: { type: STREAMABLE_HTTP, url: value.url.trim(), headers: rowsToRecord(value.headers) },
    ...(prefill === undefined ? {} : { discovered: prefill.discovered }),
    ...(clientId === '' ? {} : { oauthClient: { clientId, ...(clientSecret === '' ? {} : { clientSecret }) } }),
  };
}

/**
 * Installs a server from a registry, npm or PyPI, or adds a program or an HTTP address by hand, then opens its page.
 * A new HTTP server is asked whether it wants a sign-in, which its page then offers.
 */
export function InstallDialog({ open, onOpenChange, prefill }: InstallDialogProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<RegistryEntry | null>(null);
  const registries = useQuery({
    queryKey: ['mcp-router', 'registries'],
    queryFn: () => request('mcp-router', McpRegistriesDocument),
    enabled: open,
  });
  const install = useMutation({
    mutationFn: async ({ value, serverName }: { value: InstallValues; serverName: string }) => {
      const input = installInput(value, serverName, prefill);
      const { installServer } = await request('mcp-router', McpInstallServerDocument, { input });
      if (value.from === 'http') {
        // Whether it wants a sign-in; its page offers one. A failed check is its page's to explain.
        await request('mcp-router', McpCheckServerOAuthDocument, { name: installServer.name }).catch(() => undefined);
      }
      return installServer;
    },
    onSuccess: (server) => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-router', 'servers'] });
      void queryClient.invalidateQueries({ queryKey: ['mcp-router', 'lan-servers'] });
      onOpenChange(false);
      void navigate({ to: '/mcp-router/servers/$serverId', params: { serverId: server.id } });
    },
  });
  const defaultValues: InstallValues = {
    from: prefill === undefined ? 'registry' : 'http',
    registry: '',
    packageSelector: '',
    package: '',
    version: '',
    command: '',
    args: '',
    url: prefill?.url ?? '',
    headers: (prefill?.headerNames ?? []).map((key): KeyValueRow => ({ key, value: '' })),
    oauthClientId: '',
    oauthClientSecret: '',
    name: prefill?.name ?? '',
    env: [],
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => install.mutateAsync({ value, serverName: chosen?.name ?? '' }),
  });
  // What the form shows depends on these, so the dialog holds a copy of each the form's own setters keep up.
  const [from, setFrom] = useState<InstallFrom>(form.state.values.from);
  const [registry, setRegistry] = useState('');
  const [selector, setSelector] = useState('');
  const pickFrom = (next: InstallFrom) => {
    form.setFieldValue('from', next);
    setFrom(next);
  };
  const results = useInfiniteQuery({
    queryKey: ['mcp-router', 'registries', registry, 'servers', search],
    queryFn: ({ pageParam }) =>
      request('mcp-router', McpRegistryServersDocument, {
        registry,
        search: search === '' ? null : search,
        cursor: pageParam,
        limit: TOOLS_LIST_DEFAULTS.registryPageSize,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.registryServers.nextCursor,
    enabled: open && from === 'registry' && registry !== '',
  });
  const entries = (results.data?.pages ?? [])
    .flatMap((page) => page.registryServers.servers.map(registryEntryOf))
    .filter((entry) => entry !== undefined);
  const choose = (entry: RegistryEntry) => {
    setChosen(entry);
    const first = defaultSelector(entry);
    form.setFieldValue('packageSelector', first);
    fillDeclaredEnv(entry, first);
    if (form.getFieldValue('name').trim() === '') {
      form.setFieldValue('name', suggestServerName(entry.name));
    }
  };
  // The env vars a package declares start as rows, with the registry's value or default where it has one.
  const fillDeclaredEnv = (entry: RegistryEntry, next: string) => {
    setSelector(next);
    const choice = entry.choices.find((candidate) => candidate.selector === next);
    form.setFieldValue(
      'env',
      (choice?.envVars ?? []).map((envVar) => ({ key: envVar.name, value: envVar.value ?? '' })),
    );
  };
  const chosenChoice = chosen?.choices.find((choice) => choice.selector === selector);
  const requiredEnv = (chosenChoice?.envVars ?? []).filter((envVar) => envVar.isRequired === true);
  const isByHand = BY_HAND.has(from);

  const registryPart = (
    <>
      <SelectField
        form={form}
        name="registry"
        label="Registry"
        placeholder={registries.data?.registries.length === 0 ? 'Add a registry first' : 'Choose a registry'}
        options={(registries.data?.registries ?? []).map((entry) => ({ value: entry.name, label: entry.name }))}
        listeners={{
          onChange: ({ value }) => {
            setRegistry(value);
            setChosen(null);
          },
        }}
        validators={{
          onChange: ({ value, fieldApi }) =>
            fieldApi.form.getFieldValue('from') === 'registry' && value === '' ? 'Choose a registry.' : undefined,
        }}
      />
      {registry === '' ? null : (
        <div className="grid gap-2">
          <SearchInput label="Search the registry" placeholder="Search by name" onSettledText={setSearch} />
          <LoadState
            compact
            query={results}
            what="the registry's servers"
            count={entries.length}
            emptySlot={<EmptyState compact title="Nothing matches." />}
          />
          <List
            label="Servers in the registry"
            contentSlot={entries.map((entry) => (
              <ListItem
                key={`${entry.name}@${entry.version ?? ''}`}
                title={entry.title ?? entry.name}
                description={entry.description}
                meta={<RowMeta facts={[rowNameFact(entry.title, entry.name), entry.version]} />}
                selected={chosen?.name === entry.name}
                onClick={() => choose(entry)}
              />
            ))}
          />
          <LoadMoreButton
            hasMore={results.hasNextPage}
            onLoadMore={results.fetchNextPage}
            loading={results.isFetchingNextPage}
            label="Show more"
          />
        </div>
      )}
      {chosen === null || chosen.choices.length < 2 ? null : (
        <SelectField
          form={form}
          name="packageSelector"
          label={`Install ${chosen.title ?? chosen.name} as`}
          description="Which of its packages or hosted addresses to use."
          options={chosen.choices.map((choice) => ({ value: choice.selector, label: choice.label }))}
          listeners={{ onChange: ({ value }) => fillDeclaredEnv(chosen, value) }}
        />
      )}
    </>
  );

  const packagePart = (
    <FieldRow
      contentSlot={
        <>
          <InputField
            form={form}
            name="package"
            label="Package"
            placeholder={from === 'npm' ? '@modelcontextprotocol/server-everything' : 'mcp-server-fetch'}
            required
            validators={{
              onChange: ({ value, fieldApi }) => {
                const isPackage = ['npm', 'pypi'].includes(fieldApi.form.getFieldValue('from'));
                return isPackage && value.trim() === '' ? 'Name the package.' : undefined;
              },
            }}
          />
          <InputField form={form} name="version" label="Version" description="Left blank, the latest." />
        </>
      }
    />
  );

  const programPart = (
    <>
      <InputField
        form={form}
        name="command"
        label="Command"
        placeholder="npx"
        description="The program mcp-router starts, never through a shell."
        required
        validators={{
          onChange: ({ value, fieldApi }) =>
            fieldApi.form.getFieldValue('from') === 'program' && value.trim() === '' ? 'Name the program.' : undefined,
        }}
      />
      <TextareaField
        form={form}
        name="args"
        label="Arguments"
        description="One per line."
        placeholder={'-y\nsome-mcp-server'}
        rows={3}
        className="font-mono"
      />
    </>
  );

  const httpPart = (
    <>
      <InputField
        form={form}
        name="url"
        label="URL"
        placeholder="https://mcp.example.com/mcp"
        description="A streamable HTTP server that mcp-router passes calls on to."
        required
        validators={{
          onChange: ({ value, fieldApi }) =>
            fieldApi.form.getFieldValue('from') === 'http' ? httpUrlError(value) : undefined,
        }}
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
        validators={{
          onChange: ({ value, fieldApi }) =>
            fieldApi.form.getFieldValue('from') === 'http' ? headersError(value) : undefined,
        }}
      />
      <Collapsible
        title="OAuth client"
        description="Most servers that ask for a sign-in register mcp-router on their own. Fill these in only for one that needs a client set up in advance."
        contentClassName="flex flex-col gap-4 pt-2"
        contentSlot={
          <>
            <InputField form={form} name="oauthClientId" label="Client ID" autoComplete="off" />
            <PasswordField
              form={form}
              name="oauthClientSecret"
              label="Client secret"
              autoComplete="new-password"
              placeholder="None"
            />
          </>
        }
      />
    </>
  );

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={prefill === undefined ? 'Add a server' : `Add ${prefill.name}`}
      description="Installing from npm or PyPI downloads the package on mcp-router's host, which can take a minute."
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
          {prefill === undefined ? (
            <SegmentedGroup aria-label="Where it comes from" value={from} onValueChange={pickFrom}>
              {FROM.map((choice) => (
                <SegmentedButton key={choice.value} value={choice.value}>
                  {choice.label}
                </SegmentedButton>
              ))}
            </SegmentedGroup>
          ) : null}
          {from === 'registry' ? registryPart : null}
          {from === 'npm' || from === 'pypi' ? packagePart : null}
          {from === 'program' ? programPart : null}
          {from === 'http' ? httpPart : null}
          <form.Subscribe selector={(state) => state.values.name.trim()}>
            {(name) => (
              <InputField
                form={form}
                name="name"
                label="Name"
                required={isByHand}
                description={
                  name === '' || nameError(name) !== undefined
                    ? 'Its endpoint is /mcp/<name>, and its tools <name>__<tool> through the gathered one.'
                    : `Its endpoint is ${serverMcpPath(name)}.${isByHand ? '' : ' Left blank, it is named after the package.'}`
                }
                validators={{
                  onChange: ({ value, fieldApi }) => {
                    const typed = value.trim();
                    if (typed === '') {
                      return BY_HAND.has(fieldApi.form.getFieldValue('from')) ? 'Name it.' : undefined;
                    }
                    return nameError(typed);
                  },
                }}
              />
            )}
          </form.Subscribe>
          {from === 'http' ? null : (
            <KeyValueRowsField
              form={form}
              name="env"
              label="Environment"
              description={
                requiredEnv.length === 0
                  ? 'Env vars the program is started with.'
                  : `Env vars the program is started with. It needs ${requiredEnv.map((envVar) => envVar.name).join(', ')}.`
              }
              keyLabel="Variable"
              valueLabel="Value"
              addLabel="Add variable"
              removeLabel="Remove variable"
            />
          )}
        </>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton
            disabled={from === 'registry' && chosen === null}
            loadingLabel={isByHand ? 'Adding…' : 'Installing…'}
            isEdit={false}
            createLabel={isByHand ? 'Add server' : 'Install'}
          />
        </>
      )}
    />
  );
}
