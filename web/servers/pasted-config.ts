import { fromMcpServersJson, type McpServerConfig } from '@cubicecho/agent-mcp-pool/servers';
import type { KeyValueRow } from '../lib/key-value.ts';
import type { ServerDraft } from './server-draft.ts';

/**
 * One server read from a pasted config, as the server dialog fills its fields from it. A paste says nothing of
 * isolation or keeping warm, so the dialog keeps the ones chosen.
 */
export interface PastedServer extends Omit<ServerDraft, 'isolation' | 'keepWarm'> {
  /** Its headers for a URL, its environment for a command: the rows the secrets editor starts with. */
  secrets: KeyValueRow[];
}

/** What reading a paste found: the servers in the order it lists them, or why there are none. */
export type PastedConfig = { servers: PastedServer[] } | { error: string };

/** What a paste that is no JSON at all is told. */
const NOT_JSON = 'That is not JSON. Paste a server’s entry, or the whole "mcpServers" or "servers" block.';

/**
 * The id the importer gives a bare body, which has no key to take one from. It starts with a NUL so no real key
 * matches it: a server carrying it came from a bare body, and the dialog leaves its name to be typed.
 */
const BARE_BODY = '\u0000bare';

/** A comma before a closing brace or bracket: the usual copy-paste slip, which JSON refuses. */
const TRAILING_COMMA = /,(\s*[}\]])/g;

/**
 * Reads a pasted MCP config: Claude Desktop's and Claude Code's `mcpServers`, VS Code's `servers`, one named entry
 * (with or without the braces around it), or a bare `{ command, args, env }` or `{ url, headers }` body.
 *
 * @param text - What was pasted.
 * @returns Every server in it, or a sentence saying why none could be read. `${VAR}` placeholders are left as
 * written, since the browser has nothing to fill them from: the person fills them in the rows.
 */
export function readPastedConfig(text: string): PastedConfig {
  const json = jsonOf(text);
  if (json === undefined) {
    return { error: NOT_JSON };
  }
  try {
    return { servers: fromMcpServersJson(json, { env: {}, name: BARE_BODY }).map(pastedServerOf) };
  } catch (error) {
    return { error: sentenceOf(error instanceof Error ? error.message : String(error)) };
  }
}

/**
 * Parses the paste, forgiving a trailing comma and a named entry copied without its braces.
 *
 * @param text - What was pasted.
 * @returns The parsed value, or undefined when no reading of it is JSON.
 */
function jsonOf(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === '') {
    return undefined;
  }
  const candidates = [trimmed, `{${trimmed}}`].flatMap((candidate) => [
    candidate,
    candidate.replace(TRAILING_COMMA, '$1'),
  ]);
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // The next reading may parse.
    }
  }
  return undefined;
}

/**
 * Turns the importer's row into the dialog's fields.
 *
 * @param row - One server, as agent-mcp-pool reads it.
 * @returns Its name (empty for a bare body, which has none), kind, address and secrets.
 */
function pastedServerOf(row: McpServerConfig): PastedServer {
  const name = row.id === BARE_BODY ? '' : row.id;
  if (row.transport === 'http') {
    return { name, kind: 'url', url: row.url, command: '', argsText: '', secrets: rowsOf(row.headers) };
  }
  const args = (row.args ?? []).map((arg: unknown) => String(arg));
  return { name, kind: 'command', url: '', command: row.command, argsText: args.join('\n'), secrets: rowsOf(row.env) };
}

/**
 * Turns a record into name and value rows.
 *
 * @param record - Headers or an environment, whose values a hand-written config may hold as numbers.
 * @returns A row per entry, each value a string.
 */
function rowsOf(record: Record<string, unknown> | null | undefined): KeyValueRow[] {
  return Object.entries(record ?? {}).map(([key, value]) => ({ key, value: String(value) }));
}

/**
 * Makes the importer's message read as a sentence.
 *
 * @param message - Such as `no server found in that config`.
 * @returns Such as `No server found in that config.`
 */
function sentenceOf(message: string): string {
  const capitalised = message.charAt(0).toUpperCase() + message.slice(1);
  return capitalised.endsWith('.') ? capitalised : `${capitalised}.`;
}
