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

/** The events of a streamed answer, in order. */
export const FAKE_STREAM_CHUNKS = [
  { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'Hel' } }] },
  { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'lo' } }] },
];

/** The last event before `[DONE]` when `stream_options.include_usage` asks for it, as OpenAI sends it. */
export const FAKE_USAGE_CHUNK = {
  id: 'c1',
  object: 'chat.completion.chunk',
  choices: [],
  usage: { prompt_tokens: 3, completion_tokens: 2 },
};

/** What a chat completion that is not streamed reports. */
export const FAKE_CHAT_USAGE = { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 };

/** What a response of the Responses API reports, streamed or not. */
export const FAKE_RESPONSES_USAGE = { input_tokens: 20, output_tokens: 5, total_tokens: 25 };

/** What the fake says when it refuses `stream_options`, as an older OpenAI-compatible server does. */
export const FAKE_STREAM_OPTIONS_REFUSAL = 'Unrecognized request argument supplied: stream_options';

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
  /** Refuse a body with `stream_options` with a 400 naming it. */
  refuseStreamOptions?: boolean;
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
 * @param options - Whether it answers as llama.cpp, and whether it refuses `stream_options`.
 * @returns The provider, listening.
 */
export async function startFakeProvider({
  llamaCpp = false,
  refuseStreamOptions = false,
}: FakeProviderOptions = {}): Promise<FakeProvider> {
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
    const isRefused = refuseStreamOptions && 'stream_options' in body;
    if (isRefused) {
      response
        .writeHead(HttpStatus.BadRequest, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: FAKE_STREAM_OPTIONS_REFUSAL, type: 'invalid_request_error' } }));
      return;
    }
    if (url === '/v1/chat/completions') {
      if (body.stream === true) {
        response.writeHead(HttpStatus.Ok, {
          'content-type': 'text/event-stream',
          'x-ratelimit-remaining-tokens': '42',
        });
        const options = body.stream_options as { include_usage?: boolean } | undefined;
        const chunks = options?.include_usage === true ? [...FAKE_STREAM_CHUNKS, FAKE_USAGE_CHUNK] : FAKE_STREAM_CHUNKS;
        for (const chunk of chunks) {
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
      response.end(
        JSON.stringify({ object: 'chat.completion', choices: [{ index: 0, message }], usage: FAKE_CHAT_USAGE }),
      );
      return;
    }
    const isResponse = url === '/v1/responses' && body.input === 'count me';
    if (isResponse) {
      const answered = { id: 'r1', object: 'response', status: 'completed', usage: FAKE_RESPONSES_USAGE };
      if (body.stream === true) {
        response.writeHead(HttpStatus.Ok, { 'content-type': 'text/event-stream' });
        response.write(
          `event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'r1', usage: null } })}\n\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, CHUNK_GAP_MS));
        response.write(
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Hi' })}\n\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, CHUNK_GAP_MS));
        response.end(
          `event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: answered })}\n\n`,
        );
        return;
      }
      response.writeHead(HttpStatus.Ok, { 'content-type': 'application/json' }).end(JSON.stringify(answered));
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
