import {
  type CallToolResult,
  createMcpServer,
  inputRequired,
  isSpecType,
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

/** What `ask` asks. */
export const ASK_MESSAGE = 'Which colour?';

/** The form `ask` asks for: one text field, `colour`. */
const COLOUR_FORM = {
  type: 'object' as const,
  properties: { colour: { type: 'string' as const } },
  required: ['colour'],
};

/** The key `ask` asks under on a 2026-07-28 connection. */
const COLOUR_KEY = 'colour';

/**
 * Says what a server heard back from its question.
 *
 * @param who - Which fixture.
 * @param answer - The answer, as the client sent it.
 * @returns `<who> heard <colour>` for an accepted answer, `<who> heard <action>` for another, and `<who> heard
 *   nothing` for what is no answer.
 */
function heard(who: string, answer: unknown): CallToolResult {
  if (!isSpecType.ElicitResult(answer)) {
    return textResult(`${who} heard nothing`);
  }
  const content = new Map(Object.entries(answer.content ?? {}));
  const colour = answer.action === 'accept' ? content.get('colour') : undefined;
  return textResult(`${who} heard ${typeof colour === 'string' ? colour : answer.action}`);
}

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
      // An array answer: a 2025 client is told `{ result }` in the listing, so the call must answer the same.
      server.registerTool(
        'names',
        { description: 'Names its fixture, as a list.', inputSchema: z.object({}), outputSchema: z.array(z.string()) },
        async () => ({ content: [{ type: 'text', text: who }], structuredContent: [who] }),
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
      // Asks in the middle of the call: a request on a 2025 connection, `input_required` on a 2026-07-28 one.
      server.registerTool(
        'ask',
        { description: 'Asks which colour, and answers what it heard.', inputSchema: z.object({}) },
        async (_args, ctx) => {
          const question = { mode: 'form' as const, message: ASK_MESSAGE, requestedSchema: COLOUR_FORM };
          if (ctx.mcpReq.envelope === undefined) {
            return heard(who, await ctx.mcpReq.elicitInput(question));
          }
          const response = ctx.mcpReq.inputResponses?.[COLOUR_KEY];
          if (response === undefined) {
            return inputRequired({
              inputRequests: { [COLOUR_KEY]: { method: 'elicitation/create', params: question } },
            });
          }
          return heard(who, response);
        },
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
