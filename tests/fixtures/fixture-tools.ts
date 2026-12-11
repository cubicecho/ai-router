import {
  type CallToolResult,
  createMcpServer,
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceTemplate,
} from '@cubicecho/mcp-host';
import { z } from 'zod';

// The tools, prompt and resources both fixture servers offer, so a test can tell from an answer which server gave it.

/** The fixture's one resource. */
export const NOTES_URI = 'fixture://notes';

/** What `greet`'s `name` completes from. */
export const GREET_NAMES = ['Ada', 'Alan', 'Grace'];

/** What the template `fixture://notes/{id}`'s `id` completes from. */
export const NOTE_IDS = ['7', '42', '71'];

/**
 * What a fixture server tells its clients.
 *
 * @param who - Which fixture.
 * @returns Its instructions, two paragraphs so a test sees them kept whole.
 */
export function fixtureInstructions(who: string): string {
  return `Call ${who}'s echo to hear it back.\n\nIts notes are at ${NOTES_URI}.`;
}

/**
 * Answers with one line of text.
 *
 * @param text - The text.
 * @returns The result.
 */
function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

/**
 * Completes `greet`'s `name` or the note template's `id` from what has been typed. Anything else is refused, so a
 * test sees the ref arrive as the fixture named it.
 *
 * @param who - Which fixture this is, put before every suggestion.
 * @param ref - The prompt or template the argument belongs to.
 * @param argument - The argument and what is in it so far.
 * @returns The suggestions as `<who>:<value>`, and how many there are.
 */
function completeFixture(
  who: string,
  ref: { type: string; name?: string; uri?: string },
  argument: { name: string; value: string },
) {
  const isGreet = ref.type === 'ref/prompt' && ref.name === 'greet' && argument.name === 'name';
  const isNote = ref.type === 'ref/resource' && ref.uri === `${NOTES_URI}/{id}` && argument.name === 'id';
  if (!isGreet && !isNote) {
    throw new ProtocolError(ProtocolErrorCode.InvalidParams, `${who} cannot complete that.`);
  }
  const values = (isGreet ? GREET_NAMES : NOTE_IDS)
    .filter((value) => value.startsWith(argument.value))
    .map((value) => `${who}:${value}`);
  return { completion: { values, total: values.length, hasMore: false } };
}

/**
 * Builds a fixture server's factory: `echo` answers `<who>: <text>`, `secret` answers the value it was given at
 * start, so a test can see the sealed env or headers arrive, and `link` answers a link to {@link NOTES_URI} and the
 * notes embedded. The prompt `greet` and the resources `fixture://notes` and `fixture://notes/{id}` answer with
 * `<who>` in them too, and `greet`'s `name` and the template's `id` complete (`completeFixture`). Its instructions are
 * {@link fixtureInstructions}.
 *
 * @param who - Which fixture this is, put before every echo.
 * @param secret - Reads the secret the fixture was started with.
 * @returns The factory.
 */
export function fixtureServer(who: string, secret: () => string) {
  return createMcpServer({
    name: `fixture-${who}`,
    version: '1.0.0',
    instructions: fixtureInstructions(who),
    register: (server: McpServer) => {
      server.registerTool(
        'echo',
        { description: 'Echoes its text.', inputSchema: z.object({ text: z.string() }) },
        async ({ text }) => textResult(`${who}: ${text}`),
      );
      server.registerTool(
        'secret',
        { description: 'Answers the secret it was given.', inputSchema: z.object({}) },
        async () => textResult(secret()),
      );
      server.registerTool(
        'link',
        { description: 'Links to the notes, and embeds them.', inputSchema: z.object({}) },
        async () => ({
          content: [
            { type: 'resource_link', uri: NOTES_URI, name: 'notes' },
            { type: 'resource', resource: { uri: NOTES_URI, text: `${who} notes` } },
          ],
        }),
      );
      server.registerPrompt(
        'greet',
        { description: 'Greets someone.', argsSchema: z.object({ name: z.string() }) },
        ({ name }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `${who} greets ${name}` } }] }),
      );
      server.registerResource('notes', NOTES_URI, { mimeType: 'text/plain' }, async (uri) => ({
        contents: [{ uri: uri.href, text: `${who} notes` }],
      }));
      server.registerResource(
        'note',
        new ResourceTemplate(`${NOTES_URI}/{id}`, { list: undefined }),
        { mimeType: 'text/plain' },
        async (uri, { id }) => ({ contents: [{ uri: uri.href, text: `${who} note ${String(id)}` }] }),
      );
      // A raw handler, so the prompt's argument completes without the SDK's `completable`, which mcp-host doesn't export.
      server.server.registerCapabilities({ completions: {} });
      server.server.setRequestHandler('completion/complete', ({ params }) =>
        completeFixture(who, params.ref, params.argument),
      );
    },
  });
}
