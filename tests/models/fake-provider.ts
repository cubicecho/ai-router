import { createServer, type IncomingMessage, type Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { portOf } from '../helpers.ts';

// An OpenAI-compatible provider on a local port, for the models door and testProvider. It serves under `/v1`.

/** The key the fake provider accepts. */
export const FAKE_PROVIDER_KEY = 'sk-fake-provider';

/** The models it lists. */
export const FAKE_PROVIDER_MODELS = ['qwen3:32b', 'llama3:8b'];

/** The events of a streamed answer, in order, the last before `[DONE]` carrying the usage. */
export const FAKE_STREAM_CHUNKS = [
  { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'Hel' } }] },
  { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'lo' } }] },
  { id: 'c1', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } },
];

/** A chat call the provider was sent. */
export interface ReceivedCall {
  authorization: string | undefined;
  body: Record<string, unknown>;
}

/** The provider, and what it was sent. */
export interface FakeProvider {
  /** Its base URL, `http://127.0.0.1:<port>/v1`. */
  baseUrl: string;
  /** Every chat call, in order. */
  calls: ReceivedCall[];
  close: () => Promise<void>;
}

/** How long it waits between stream events, so they arrive as separate chunks. */
const CHUNK_GAP_MS = 5;

/**
 * Reads a request's body as JSON.
 *
 * @param request - The request.
 * @returns The parsed body.
 */
async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  for await (const part of request) {
    parts.push(Buffer.from(part));
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

/**
 * Starts the fake provider on a free port.
 *
 * @returns The provider, listening.
 */
export async function startFakeProvider(): Promise<FakeProvider> {
  const calls: ReceivedCall[] = [];
  const server: Server = createServer(async (request, response) => {
    const isAuthorized = request.headers.authorization === `Bearer ${FAKE_PROVIDER_KEY}`;
    if (!isAuthorized) {
      response
        .writeHead(HttpStatus.Unauthorized, { 'content-type': 'application/json' })
        .end('{"error":{"message":"bad key"}}');
      return;
    }
    if (request.method === 'GET' && request.url === '/v1/models') {
      const data = FAKE_PROVIDER_MODELS.map((id) => ({ id, object: 'model' }));
      response
        .writeHead(HttpStatus.Ok, { 'content-type': 'application/json' })
        .end(JSON.stringify({ object: 'list', data }));
      return;
    }
    if (request.method === 'POST' && request.url === '/v1/chat/completions') {
      const body = await readJson(request);
      calls.push({ authorization: request.headers.authorization, body });
      if (body.stream === true) {
        response.writeHead(HttpStatus.Ok, {
          'content-type': 'text/event-stream',
          'x-ratelimit-remaining-tokens': '42',
        });
        for (const chunk of FAKE_STREAM_CHUNKS) {
          response.write(`data: ${JSON.stringify(chunk)}\n\n`);
          await new Promise((resolve) => setTimeout(resolve, CHUNK_GAP_MS));
        }
        response.end('data: [DONE]\n\n');
        return;
      }
      response.writeHead(HttpStatus.Ok, {
        'content-type': 'application/json',
        'retry-after': '3',
        'x-ratelimit-remaining-requests': '9',
        'x-provider-secret': 'not for the caller',
      });
      const message = { role: 'assistant', content: `You asked ${String(body.model)}.` };
      response.end(JSON.stringify({ object: 'chat.completion', choices: [{ index: 0, message }] }));
      return;
    }
    response.writeHead(HttpStatus.NotFound).end();
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return {
    baseUrl: `http://127.0.0.1:${portOf(server)}/v1`,
    calls,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
