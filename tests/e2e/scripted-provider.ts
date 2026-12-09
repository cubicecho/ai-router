import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { portOf } from '../helpers.ts';

// An OpenAI-compatible provider that follows a script: its first chat call asks for one tool call, and every later
// call answers `Answer <n>`, n counting every call it was sent. It streams when asked to.

/** The key it accepts. */
export const SCRIPTED_PROVIDER_KEY = 'sk-scripted';

/** The tool call its first answer asks for. */
export interface ScriptedToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

/** The provider, and the chat calls it was sent. */
export interface ScriptedProvider {
  /** `http://127.0.0.1:<port>/v1`. */
  baseUrl: string;
  /** Every chat call's body, in order. */
  calls: Record<string, unknown>[];
  close(): Promise<void>;
}

/** The usage each answer reports. */
const USAGE = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 };

/**
 * Reads a request's JSON body.
 *
 * @param request - The request.
 * @returns The body.
 */
async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  for await (const part of request) {
    parts.push(Buffer.from(part));
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

/**
 * Answers one chat call, as a stream or as one body.
 *
 * @param response - The response.
 * @param isStream - Whether the call asked for a stream.
 * @param message - The assistant's message.
 * @param finishReason - Why it stopped.
 */
function answer(
  response: ServerResponse,
  isStream: boolean,
  message: Record<string, unknown>,
  finishReason: string,
): void {
  if (!isStream) {
    response.writeHead(HttpStatus.Ok, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        id: 'scripted',
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: finishReason }],
        usage: USAGE,
      }),
    );
    return;
  }
  const chunk = (delta: object, reason: string | null, usage?: object): string =>
    `data: ${JSON.stringify({
      id: 'scripted',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: reason }],
      ...(usage === undefined ? {} : { usage }),
    })}\n\n`;
  response.writeHead(HttpStatus.Ok, { 'content-type': 'text/event-stream' });
  const toolCalls = message.tool_calls as Record<string, unknown>[] | undefined;
  const delta =
    toolCalls === undefined
      ? message
      : { role: 'assistant', tool_calls: toolCalls.map((call, index) => ({ index, ...call })) };
  response.write(chunk(delta, null));
  response.write(chunk({}, finishReason, USAGE));
  response.end('data: [DONE]\n\n');
}

/**
 * Starts the provider on a free port.
 *
 * @param toolCall - The tool call its first answer asks for.
 * @returns The provider, listening.
 */
export async function startScriptedProvider(toolCall: ScriptedToolCall): Promise<ScriptedProvider> {
  const calls: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${SCRIPTED_PROVIDER_KEY}`) {
      response.writeHead(HttpStatus.Unauthorized).end();
      return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(HttpStatus.NotFound).end();
      return;
    }
    const body = await readJson(request);
    calls.push(body);
    const isStream = body.stream === true;
    if (calls.length === 1) {
      const call = {
        id: 'call_1',
        type: 'function',
        function: { name: toolCall.name, arguments: JSON.stringify(toolCall.arguments) },
      };
      answer(response, isStream, { role: 'assistant', content: null, tool_calls: [call] }, 'tool_calls');
      return;
    }
    answer(response, isStream, { role: 'assistant', content: `Answer ${calls.length}` }, 'stop');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${portOf(server)}/v1`,
    calls,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
