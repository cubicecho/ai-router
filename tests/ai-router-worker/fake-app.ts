import { randomUUIDv7 } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RunEventInput } from '@cubicecho/agent-core';
import {
  type Assignment,
  type ChannelMessage,
  type ChatMessage,
  type ClaimAnswer,
  Harness,
  type Hello,
  helloSchema,
  type RunFinish,
  runEventsBatchSchema,
  runFinishSchema,
} from '../../protocol/worker.ts';

/** The workspace every fake assignment runs in. */
export const WORKSPACE = 'x';
/** The id the fake app gives every worker. */
export const WORKER_ID = 'worker-1';

/** The model's side of one chat completion, scripted by a test. */
export type ModelScript = (request: { messages: ChatMessage[] }, response: ServerResponse) => void | Promise<void>;

/** A fake ai-router: the worker doors, a streaming model at `/v1`, and an MCP door with no tools. */
export interface FakeApp {
  url: string;
  hellos: Hello[];
  events: Map<string, RunEventInput[]>;
  finishes: Map<string, RunFinish>;
  /** Each run's terminal output, as posted. */
  terminal: Map<string, string>;
  /** The runs whose terminal the worker said closed, in order. */
  terminalClosed: string[];
  /** The chat completion requests, in order. */
  modelCalls: { messages: ChatMessage[] }[];
  /** Answers each chat completion. */
  model: ModelScript;
  /** Queues a task for the next claim, and returns its assignment. */
  queue(messages?: ChatMessage[], overrides?: Partial<Assignment>): Assignment;
  /** Writes a message on every open channel. */
  push(message: ChannelMessage): void;
  /** Ends every open channel. */
  dropChannels(): void;
  close(): Promise<void>;
}

/**
 * Streams a plain answer as an OpenAI-compatible chat completion.
 *
 * @param response - The response to write.
 * @param text - The answer.
 */
export function streamAnswer(response: ServerResponse, text: string): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const chunk = (delta: object, finishReason: string | null, usage?: object): string =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'fake',
      choices: [{ index: 0, delta, finish_reason: finishReason }],
      ...(usage === undefined ? {} : { usage }),
    })}\n\n`;
  response.write(chunk({ role: 'assistant', content: text }, null));
  response.write(chunk({}, 'stop', { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }));
  response.end('data: [DONE]\n\n');
}

/**
 * Reads a request's JSON body.
 *
 * @param request - The request.
 * @returns The parsed body, or undefined when it is empty.
 */
async function readJson(request: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of request) {
    text += String(chunk);
  }
  return text === '' ? undefined : JSON.parse(text);
}

/**
 * Answers the MCP door: a server with no tools, over plain JSON responses.
 *
 * @param body - The JSON-RPC message.
 * @param response - The response to write.
 */
function answerMcp(body: unknown, response: ServerResponse): void {
  const message = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (message.id === undefined) {
    response.writeHead(202).end();
    return;
  }
  const reply = (payload: object): void => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...payload }));
  };
  const params = (message.params ?? {}) as { protocolVersion?: string };
  if (message.method === 'initialize') {
    reply({
      result: {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fake', version: '1.0.0' },
      },
    });
  } else if (message.method === 'tools/list') {
    reply({ result: { tools: [] } });
  } else {
    reply({ error: { code: -32601, message: 'Method not found' } });
  }
}

/**
 * Starts a fake app on a free port.
 *
 * @returns The app.
 */
export async function startFakeApp(): Promise<FakeApp> {
  const assignments: Assignment[] = [];
  const channels = new Set<ServerResponse>();
  const app: FakeApp = {
    url: '',
    hellos: [],
    events: new Map(),
    finishes: new Map(),
    terminal: new Map(),
    terminalClosed: [],
    modelCalls: [],
    model: (_request, response) => streamAnswer(response, 'Hello there'),
    queue: (messages = [{ role: 'user', content: 'Say hello.' }], overrides = {}) => {
      const assignment: Assignment = {
        runId: randomUUIDv7(),
        taskId: randomUUIDv7(),
        workspace: WORKSPACE,
        harness: Harness.AgentCore,
        model: 'fake',
        systemPrompt: 'Be brief.',
        messages,
        modelsUrl: `${app.url}/v1`,
        mcpUrl: `${app.url}/mcp/w/${WORKSPACE}`,
        harnessSession: null,
        ...overrides,
      };
      assignments.push(assignment);
      return assignment;
    },
    push: (message) => {
      for (const channel of channels) {
        channel.write(`data: ${JSON.stringify(message)}\n\n`);
      }
    },
    dropChannels: () => {
      for (const channel of channels) {
        channel.end();
      }
      channels.clear();
    },
    close: () =>
      new Promise((resolve) => {
        app.dropChannels();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };

  const server = createServer(async (request, response) => {
    const path = request.url ?? '';
    const runDoor = /^\/workers\/runs\/([^/]+)\/(events|finish|terminal|terminal\/closed)$/.exec(path);
    if (request.method === 'POST' && path === '/workers/hello') {
      app.hellos.push(helloSchema.parse(await readJson(request)));
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ workerId: WORKER_ID }));
    } else if (request.method === 'GET' && path === `/workers/${WORKER_ID}/channel`) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': open\n\n');
      channels.add(response);
      response.on('close', () => channels.delete(response));
    } else if (request.method === 'POST' && path === `/workers/${WORKER_ID}/claim`) {
      await readJson(request);
      const assignment = assignments.shift();
      if (assignment === undefined) {
        response.writeHead(204).end();
      } else {
        // On the wire, the doors are paths on the app: the worker puts them back under the address it dialed.
        const { modelsUrl, mcpUrl, ...answer } = assignment;
        const claimAnswer: ClaimAnswer = {
          ...answer,
          modelsPath: modelsUrl.slice(app.url.length),
          mcpPath: mcpUrl.slice(app.url.length),
        };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(claimAnswer));
      }
    } else if (request.method === 'POST' && runDoor !== null) {
      const [, runId = '', door] = runDoor;
      if (door === 'terminal') {
        let bytes = '';
        for await (const chunk of request) {
          bytes += String(chunk);
        }
        app.terminal.set(runId, (app.terminal.get(runId) ?? '') + bytes);
        response.writeHead(200).end();
        return;
      }
      if (door === 'terminal/closed') {
        await readJson(request);
        app.terminalClosed.push(runId);
        response.writeHead(204).end();
        return;
      }
      const body = await readJson(request);
      if (door === 'events') {
        const { events } = runEventsBatchSchema.parse(body);
        app.events.set(runId, [...(app.events.get(runId) ?? []), ...events]);
      } else {
        app.finishes.set(runId, runFinishSchema.parse(body));
      }
      response.writeHead(200).end();
    } else if (request.method === 'POST' && path === `/v1/chat/completions`) {
      const body = (await readJson(request)) as { messages: ChatMessage[] };
      app.modelCalls.push(body);
      await app.model(body, response);
    } else if (request.method === 'POST' && path === `/mcp/w/${WORKSPACE}`) {
      answerMcp(await readJson(request), response);
    } else if (path === `/mcp/w/${WORKSPACE}`) {
      response.writeHead(405).end();
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  app.url = `http://127.0.0.1:${port}`;
  return app;
}
