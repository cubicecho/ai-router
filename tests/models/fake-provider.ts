import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server } from 'node:http';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { portOf } from '../helpers.ts';

// An OpenAI-compatible provider on a local port, for the models door and testProvider. It serves under `/v1`; as
// llama.cpp, it also serves `/props` at its root.

/** The key the fake provider accepts. */
export const FAKE_PROVIDER_KEY = 'sk-fake-provider';

/** The models it lists. */
export const FAKE_PROVIDER_MODELS = ['qwen3:32b', 'llama3:8b'];

/** The window the llama.cpp fake serves its running model in, in tokens. */
export const FAKE_SERVED_WINDOW = 8192;

/** The llama.cpp fake's running model; the other is a router's model that is not loaded. */
export const FAKE_LOADED_MODEL = 'qwen3:32b';

/** The events of a streamed answer, in order, the last before `[DONE]` carrying the usage. */
export const FAKE_STREAM_CHUNKS = [
  { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'Hel' } }] },
  { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'lo' } }] },
  { id: 'c1', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } },
];

/** A call the provider was sent. */
export interface ReceivedCall {
  /** The path and query it was sent to, such as `/v1/embeddings`. */
  path: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

/** The provider, and what it was sent. */
export interface FakeProvider {
  /** Its base URL, `http://127.0.0.1:<port>/v1`. */
  baseUrl: string;
  /** Every POST under `/v1`, in order. */
  calls: ReceivedCall[];
  /** The headers of every request it was sent, the model lists included, in order. */
  headers: IncomingHttpHeaders[];
  /** The path and query of every GET, in order, such as `/v1/models`. */
  gets: string[];
  close: () => Promise<void>;
}

/** Where it serves, under its origin. */
const BASE_PATH = '/v1/';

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

/** How the fake provider behaves. */
export interface FakeProviderOptions {
  /** Answer as llama.cpp's router: `owned_by: llamacpp` and a status on each listed model, and `/props`. */
  llamaCpp?: boolean;
}

/**
 * A model as the fake lists it.
 *
 * @param id - The model.
 * @param llamaCpp - Whether to list it as llama.cpp's router does.
 * @returns The entry.
 */
function listedModel(id: string, llamaCpp: boolean): Record<string, unknown> {
  if (!llamaCpp) {
    return { id, object: 'model' };
  }
  const status = { value: id === FAKE_LOADED_MODEL ? 'loaded' : 'unloaded' };
  return { id, object: 'model', owned_by: 'llamacpp', meta: { n_ctx_train: 40_960 }, status };
}

/**
 * Starts the fake provider on a free port.
 *
 * @param options - Whether it answers as llama.cpp.
 * @returns The provider, listening.
 */
export async function startFakeProvider({ llamaCpp = false }: FakeProviderOptions = {}): Promise<FakeProvider> {
  const calls: ReceivedCall[] = [];
  const headers: IncomingHttpHeaders[] = [];
  const gets: string[] = [];
  const server: Server = createServer(async (request, response) => {
    headers.push(request.headers);
    const url = request.url ?? '';
    if (request.method === 'GET') {
      gets.push(url);
    }
    const isAuthorized = request.headers.authorization === `Bearer ${FAKE_PROVIDER_KEY}`;
    if (!isAuthorized) {
      response
        .writeHead(HttpStatus.Unauthorized, { 'content-type': 'application/json' })
        .end('{"error":{"message":"bad key"}}');
      return;
    }
    if (request.method === 'GET' && url === '/v1/models') {
      const data = FAKE_PROVIDER_MODELS.map((id) => listedModel(id, llamaCpp));
      response
        .writeHead(HttpStatus.Ok, { 'content-type': 'application/json' })
        .end(JSON.stringify({ object: 'list', data }));
      return;
    }
    const isProps = llamaCpp && request.method === 'GET' && url.startsWith('/props?');
    if (isProps) {
      const model = new URL(url, 'http://fake.invalid').searchParams.get('model');
      const props = { model_path: `/models/${model}.gguf`, default_generation_settings: { n_ctx: FAKE_SERVED_WINDOW } };
      response.writeHead(HttpStatus.Ok, { 'content-type': 'application/json' }).end(JSON.stringify(props));
      return;
    }
    const isCall = request.method === 'POST' && url.startsWith(BASE_PATH);
    if (!isCall) {
      response.writeHead(HttpStatus.NotFound).end();
      return;
    }
    const body = await readJson(request);
    calls.push({ path: url, authorization: request.headers.authorization, body });
    if (url === '/v1/chat/completions') {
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
    // Any other call is echoed: where it came and the model it named.
    response
      .writeHead(HttpStatus.Ok, { 'content-type': 'application/json', 'x-ratelimit-remaining-requests': '8' })
      .end(JSON.stringify({ object: 'echo', path: url, model: body.model }));
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return {
    baseUrl: `http://127.0.0.1:${portOf(server)}/v1`,
    calls,
    headers,
    gets,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
