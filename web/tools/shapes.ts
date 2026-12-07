// Pure readers and rules for mcp-router's JSON columns and names. Imports only types, so the node tests can load it.
import type { KeyValueRow } from '../lib/key-value.ts';

/**
 * A server's JSON columns, read into the shapes mcp-router stores them in. The API serves them as plain JSON, so each
 * reader checks what it takes and drops what it doesn't know.
 */

/** A program mcp-router starts. */
export const STDIO = 'stdio' as const;
/** A server reached at an address over streamable HTTP. */
export const STREAMABLE_HTTP = 'streamable-http' as const;

/** Where a server came from. */
export type ServerSource =
  | { type: 'registry'; registry: string; serverName: string; version?: string | undefined }
  | { type: 'npm' | 'pypi'; package: string; version?: string | undefined }
  | { type: 'remote' };

/** How mcp-router reaches a server. */
export type ServerTransport =
  | { type: typeof STDIO; command: string; args: string[]; cwd?: string | undefined }
  | { type: typeof STREAMABLE_HTTP; url: string; headers: Record<string, string> };

/** What the UI knows about one env var, from the registry's description of it. */
export interface EnvVarMeta {
  description?: string | undefined;
  isRequired?: boolean | undefined;
  isSecret?: boolean | undefined;
  placeholder?: string | undefined;
}

/**
 * Reads a JSON value as an object.
 *
 * @param value - Anything.
 * @returns Its entries when it is a plain object; otherwise none.
 */
export function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && Array.isArray(value) === false
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Reads a JSON value as a string.
 *
 * @param value - Anything.
 * @returns It when it is a string; otherwise undefined.
 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Reads a JSON value as a list of strings.
 *
 * @param value - Anything.
 * @returns The strings in it, in order.
 */
export function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * Reads a JSON value as an object of strings: env vars, headers.
 *
 * @param value - Anything.
 * @returns Its string values by name; anything else is dropped.
 */
export function stringRecordOf(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(recordOf(value)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/**
 * Reads a server's `source`.
 *
 * @param value - The `source` field.
 * @returns Where it came from; anything unknown reads as added by hand.
 */
export function sourceOf(value: unknown): ServerSource {
  const source = recordOf(value);
  const version = textOf(source.version);
  if (source.type === 'registry') {
    return {
      type: 'registry',
      registry: textOf(source.registry) ?? '',
      serverName: textOf(source.serverName) ?? '',
      version,
    };
  }
  if (source.type === 'npm' || source.type === 'pypi') {
    return { type: source.type, package: textOf(source.package) ?? '', version };
  }
  return { type: 'remote' };
}

/**
 * Reads a server's `transport`. mcp-router answers a caller who may not manage servers with an empty one of the same
 * kind, which reads the same way.
 *
 * @param value - The `transport` field.
 * @returns How it is reached; anything that isn't streamable HTTP reads as a program.
 */
export function transportOf(value: unknown): ServerTransport {
  const transport = recordOf(value);
  if (transport.type === STREAMABLE_HTTP) {
    return { type: STREAMABLE_HTTP, url: textOf(transport.url) ?? '', headers: stringRecordOf(transport.headers) };
  }
  return {
    type: STDIO,
    command: textOf(transport.command) ?? '',
    args: stringsOf(transport.args),
    cwd: textOf(transport.cwd),
  };
}

/**
 * Reads a server's `envMeta`.
 *
 * @param value - The `envMeta` field.
 * @returns What is known of each env var, by name.
 */
export function envMetaOf(value: unknown): Record<string, EnvVarMeta> {
  return Object.fromEntries(
    Object.entries(recordOf(value)).map(([name, raw]) => {
      const meta = recordOf(raw);
      return [
        name,
        {
          description: textOf(meta.description),
          isRequired: meta.isRequired === true,
          isSecret: meta.isSecret === true,
          placeholder: textOf(meta.placeholder),
        },
      ];
    }),
  );
}

/**
 * Says where a server came from, in a few words.
 *
 * @param source - Its source.
 * @returns Such as "npm: @scope/pkg@1.2.0" or "Added by hand".
 */
export function describeSource(source: ServerSource): string {
  const at = (version: string | undefined) => (version === undefined ? '' : `@${version}`);
  if (source.type === 'registry') {
    return `${source.registry}: ${source.serverName}${at(source.version)}`;
  }
  if (source.type === 'npm') {
    return `npm: ${source.package}${at(source.version)}`;
  }
  if (source.type === 'pypi') {
    return `PyPI: ${source.package}${at(source.version)}`;
  }
  return 'Added by hand';
}

/** What each transport is called, in a few words. */
const TRANSPORT_NAMES: Readonly<Record<ServerTransport['type'], string>> = Object.freeze({
  [STDIO]: 'Program',
  [STREAMABLE_HTTP]: 'Streamable HTTP',
});

/**
 * Says how a server is reached, in a few words.
 *
 * @param transport - Its transport.
 * @returns "Program" or "Streamable HTTP".
 */
export function describeTransport(transport: ServerTransport): string {
  return TRANSPORT_NAMES[transport.type];
}

/**
 * Writes a program and its arguments as one line, quoting an argument with a space in it.
 *
 * @param transport - A stdio transport.
 * @returns Such as `node dist/index.js --port 3`.
 */
export function commandLine(transport: { command: string; args: readonly string[] }): string {
  return [transport.command, ...transport.args]
    .map((part) => (/\s/.test(part) ? JSON.stringify(part) : part))
    .join(' ');
}

/**
 * Reads arguments typed one per line.
 *
 * @param text - The text.
 * @returns The lines, each trimmed, with blank ones dropped.
 */
export function argsFromLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** The longest name or slug mcp-router takes. */
const NAME_MAX_CHARS = 64;
/** A server's name, a registry's name and a workspace's slug: mcp-router's one name rule. */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
/** What the name rule allows, in a sentence. */
export const NAME_HINT = 'Lowercase letters, digits, dots, dashes and underscores, starting with a letter or digit.';

/**
 * Checks a name as mcp-router will: a server's, a registry's, or a workspace's slug.
 *
 * @param name - The name, trimmed.
 * @returns What is wrong with it, or undefined.
 */
export function nameError(name: string): string | undefined {
  if (name.length > NAME_MAX_CHARS) {
    return `At most ${NAME_MAX_CHARS} characters.`;
  }
  return NAME_PATTERN.test(name) ? undefined : NAME_HINT;
}

/**
 * Cuts text down to the characters a name may hold, as mcp-router does.
 *
 * @param text - Any text.
 * @returns Lower-cased, each run of other characters one dash, leading non-alphanumerics dropped.
 */
function toNameChars(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '');
}

/**
 * Suggests a server's name from a package or registry name, as mcp-router does.
 *
 * @param raw - Such as "io.github.owner/repo"; only the part after the last slash is used.
 * @returns The suggestion; empty when nothing usable is left.
 */
export function suggestServerName(raw: string): string {
  const lastSegment = raw.split('/').pop() ?? raw;
  return toNameChars(lastSegment).slice(0, NAME_MAX_CHARS);
}

/**
 * Derives a workspace's slug from its name, as mcp-router does when none is given.
 *
 * @param name - The workspace's name.
 * @returns The slug; empty when the name has no usable characters.
 */
export function slugify(name: string): string {
  return toNameChars(name)
    .replace(/[-.]+$/, '')
    .slice(0, NAME_MAX_CHARS);
}

/** mcp-router's endpoint that gathers every enabled server, relative to its address. */
export const AGGREGATE_MCP_PATH = '/mcp';

/**
 * A server's own MCP endpoint, relative to mcp-router's address, which this UI doesn't know.
 *
 * @param name - The server's name.
 * @returns Such as `/mcp/github`.
 */
export function serverMcpPath(name: string): string {
  return `${AGGREGATE_MCP_PATH}/${name}`;
}

/**
 * A workspace's MCP endpoint, relative to mcp-router's address.
 *
 * @param slug - The workspace's slug.
 * @returns Such as `/mcp/w/backend`.
 */
export function workspaceMcpPath(slug: string): string {
  return `${AGGREGATE_MCP_PATH}/w/${slug}`;
}

/** Milliseconds in a second, for the timeouts the forms take in seconds. */
export const MS_PER_SECOND = 1000;
/** Seconds in a minute. */
const SECONDS_PER_MINUTE = 60;

/**
 * Says how long a timeout is.
 *
 * @param ms - The server's own timeout, or null for mcp-router's default.
 * @param fallbackMs - mcp-router's default; null when it isn't known.
 * @returns Such as "5 min" or "90 s (the default)".
 */
export function describeTimeout(ms: number | null, fallbackMs: number | null): string {
  const value = ms ?? fallbackMs;
  if (value === null) {
    return 'The default';
  }
  const seconds = Math.round(value / MS_PER_SECOND);
  const text = seconds % SECONDS_PER_MINUTE === 0 ? `${seconds / SECONDS_PER_MINUTE} min` : `${seconds} s`;
  return ms === null ? `${text} (the default)` : text;
}

/** An HTTP header name: RFC 9110's token characters. */
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** What a header value may not hold: a line break would start another header. */
const LINE_BREAK = /[\r\n]/;

/**
 * Checks header rows, name then value, and says what is wrong with the first that fails. A row with neither is the
 * one added and never filled in, and is skipped.
 *
 * @param rows - The rows typed.
 * @returns Such as "Header 2: Name the header.", or undefined when every row is a header.
 */
export function headersError(rows: readonly KeyValueRow[]): string | undefined {
  for (const [index, row] of rows.entries()) {
    const name = row.key.trim();
    const isBlankRow = name === '' && row.value === '';
    if (isBlankRow) {
      continue;
    }
    const sameName = rows.filter((other) => other.key.trim().toLowerCase() === name.toLowerCase());
    let error: string | undefined;
    if (name === '') {
      error = 'Name the header.';
    } else if (HEADER_NAME_PATTERN.test(name) === false) {
      error = 'A header name, such as Authorization.';
    } else if (sameName.length > 1) {
      error = 'That header is listed twice.';
    } else if (LINE_BREAK.test(row.value)) {
      error = 'A header value cannot hold a line break.';
    }
    if (error !== undefined) {
      return `Header ${index + 1}: ${error}`;
    }
  }
  return undefined;
}

/**
 * Checks a URL typed for a remote server.
 *
 * @param value - The text typed.
 * @returns What is wrong with it, or undefined for an http or https URL.
 *
 * @remarks
 * The same check as `baseUrlError` in `web/models/base-url.ts`, since areas don't import each other.
 */
export function httpUrlError(value: string): string | undefined {
  const text = value.trim();
  const isHttp = URL.canParse(text) && ['http:', 'https:'].includes(new URL(text).protocol);
  return isHttp ? undefined : 'Enter an http or https URL.';
}

/** One way a registry entry can be installed: one of its packages, or one of its remotes. */
export interface RegistryChoice {
  /** What `installServer` takes as `packageSelector`: the package's index, or `remote:<index>`. */
  selector: string;
  /** Such as "npm: @scope/pkg@1.2.0". */
  label: string;
  /** The env vars the package declares; none for a remote. */
  envVars: (EnvVarMeta & { name: string; value?: string | undefined })[];
}

/** A registry entry, as the install dialog reads it. */
export interface RegistryEntry {
  name: string;
  title?: string | undefined;
  description?: string | undefined;
  version?: string | undefined;
  /** Its website, else its repository. */
  link?: string | undefined;
  choices: RegistryChoice[];
}

/**
 * Reads an env var a registry package declares.
 *
 * @param value - One of its `environmentVariables`.
 * @returns Its name and what is known of it, or undefined when it has no name.
 */
function registryEnvVarOf(value: unknown): RegistryChoice['envVars'][number] | undefined {
  const envVar = recordOf(value);
  const name = textOf(envVar.name);
  if (name === undefined) {
    return undefined;
  }
  return {
    name,
    description: textOf(envVar.description),
    isRequired: envVar.isRequired === true,
    isSecret: envVar.isSecret === true,
    placeholder: textOf(envVar.placeholder),
    value: textOf(envVar.value) ?? textOf(envVar.default),
  };
}

/**
 * Reads one entry of `registryServers`: `{ server, _meta }` as a registry lists it, or a bare server.
 *
 * @param value - The entry.
 * @returns It, or undefined when it has no name.
 */
export function registryEntryOf(value: unknown): RegistryEntry | undefined {
  const outer = recordOf(value);
  const server = outer.server === undefined ? outer : recordOf(outer.server);
  const name = textOf(server.name);
  if (name === undefined) {
    return undefined;
  }
  const packages = Array.isArray(server.packages) ? server.packages : [];
  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  const packageChoices = packages.map((raw, index): RegistryChoice => {
    const pkg = recordOf(raw);
    const version = textOf(pkg.version);
    return {
      selector: String(index),
      label: `${textOf(pkg.registryType) ?? 'package'}: ${textOf(pkg.identifier) ?? ''}${version === undefined ? '' : `@${version}`}`,
      envVars: (Array.isArray(pkg.environmentVariables) ? pkg.environmentVariables : [])
        .map(registryEnvVarOf)
        .filter((envVar) => envVar !== undefined),
    };
  });
  const remoteChoices = remotes.map(
    (raw, index): RegistryChoice => ({
      selector: `remote:${index}`,
      label: `${textOf(recordOf(raw).type) ?? 'remote'}: ${textOf(recordOf(raw).url) ?? ''}`,
      envVars: [],
    }),
  );
  return {
    name,
    title: textOf(server.title),
    description: textOf(server.description),
    version: textOf(server.version),
    link: textOf(server.websiteUrl) ?? textOf(recordOf(server.repository).url),
    choices: [...packageChoices, ...remoteChoices],
  };
}

/**
 * Picks the choice to start a registry entry's install on, as mcp-router's own UI does.
 *
 * @param entry - The entry.
 * @returns The first npm package, else the first choice; `''` when there is nothing to install.
 */
export function defaultSelector(entry: RegistryEntry): string {
  const npm = entry.choices.find((choice) => choice.label.startsWith('npm:'));
  return npm?.selector ?? entry.choices[0]?.selector ?? '';
}

/** What mcp-router's sign-in window posts back, by its `type`. */
const OAUTH_SIGN_IN = 'mcp-router-oauth';

/** How a remote server's sign-in ended. */
export interface OAuthResult {
  ok: boolean;
  error?: string | undefined;
}

/**
 * Reads the message mcp-router's sign-in window posts to the window that opened it.
 *
 * @param data - The message's data.
 * @param server - The server this window signs in to.
 * @returns How it went, or undefined when the message is not that window's for this server.
 */
export function oauthResultOf(data: unknown, server: string): OAuthResult | undefined {
  const message = recordOf(data);
  const isOurs = message.type === OAUTH_SIGN_IN && message.server === server && typeof message.ok === 'boolean';
  return isOurs ? { ok: message.ok === true, error: textOf(message.error) } : undefined;
}

/** How many spaces JSON is indented by on screen. */
export const JSON_INDENT = 2;

/**
 * Writes the arguments a tool takes as a JSON object to fill in: each property, empty.
 *
 * @param schema - The tool's input schema.
 * @returns Such as `{ "query": "" }`, or `{}` when the schema names none.
 */
export function argumentsTemplate(schema: unknown): string {
  const properties = recordOf(recordOf(schema).properties);
  const blank = Object.fromEntries(Object.keys(properties).map((name) => [name, '']));
  return JSON.stringify(blank, null, JSON_INDENT);
}

/**
 * Checks arguments typed as JSON.
 *
 * @param text - The text.
 * @returns What is wrong with it, or undefined for a JSON object.
 */
export function jsonObjectError(text: string): string | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && Array.isArray(value) === false
      ? undefined
      : 'Type one JSON object.';
  } catch {
    return 'That is not JSON.';
  }
}

/**
 * Writes any answer as indented JSON.
 *
 * @param value - The answer.
 * @returns The text.
 */
export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, JSON_INDENT) ?? 'null';
}
