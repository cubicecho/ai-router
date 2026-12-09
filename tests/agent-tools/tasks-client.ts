import { MODERN_PROTOCOL_VERSION } from '@cubicecho/mcp-host';
import type { FetchTarget, Client as TestClient } from '@cubicecho/mcp-host/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { AgentTool, TASKS_EXTENSION_ID, TaskMethod } from '../../server/agent-tools/vocabulary.ts';

/** Any result, as the client reads it back. */
const anyResult = z.looseObject({});

/** A JSON-RPC answer, as far as the capture reads it. */
const answerSchema = z.looseObject({ result: z.looseObject({}).optional() });

/** A client on the modern era that declared the Tasks extension, with the extension's methods. */
export interface TasksClient {
  client: TestClient;
  /**
   * Calls `run_agent`. The SDK's client refuses a `resultType` it has no runtime for, so the result is read off the
   * wire: what the server answered, untouched.
   */
  runAgent(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  get(taskId: string): Promise<Record<string, unknown>>;
  update(taskId: string, inputResponses: Record<string, unknown>): Promise<Record<string, unknown>>;
  cancel(taskId: string): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

/**
 * Reads the JSON-RPC result out of an answer's body: plain JSON, or the last `data:` line of an event stream.
 *
 * @param body - The body.
 * @returns The result, if the body holds one.
 */
function resultOf(body: string): Record<string, unknown> | undefined {
  const lines = body.startsWith('{') ? [body] : body.split('\n').filter((line) => line.startsWith('data: '));
  const last = lines.at(-1)?.replace(/^data: /, '');
  if (last === undefined) {
    return undefined;
  }
  const parsed = answerSchema.safeParse(JSON.parse(last));
  return parsed.success ? parsed.data.result : undefined;
}

/**
 * Connects a real SDK client, pinned to the modern era, that declares the Tasks extension in its capabilities.
 *
 * @param target - The handler.
 * @returns The client.
 */
export async function connectTasksClient(target: FetchTarget): Promise<TasksClient> {
  const toolResults: Array<Record<string, unknown>> = [];
  const client = new Client(
    { name: 'tasks-test-client', version: '0.0.0' },
    {
      versionNegotiation: { mode: { pin: MODERN_PROTOCOL_VERSION } },
      capabilities: { extensions: { [TASKS_EXTENSION_ID]: {} } },
    },
  );
  const transport = new StreamableHTTPClientTransport(new URL('http://mcp.test/mcp'), {
    fetch: async (url, init) => {
      const request = new Request(url, init);
      const isToolCall = request.headers.get('mcp-method') === 'tools/call';
      const response = await target.fetch(request);
      if (isToolCall) {
        const result = resultOf(await response.clone().text());
        if (result !== undefined) {
          toolResults.push(result);
        }
      }
      return response;
    },
  });
  await client.connect(transport);
  return {
    client,
    runAgent: async (args) => {
      const seen = toolResults.length;
      try {
        await client.callTool({ name: AgentTool.Run, arguments: args });
      } catch (error) {
        if (toolResults.length === seen) {
          throw error;
        }
      }
      const result = toolResults.at(-1);
      if (result === undefined) {
        throw new Error('run_agent answered nothing.');
      }
      return result;
    },
    get: (taskId) => client.request({ method: TaskMethod.Get, params: { taskId } }, anyResult),
    update: (taskId, inputResponses) =>
      client.request({ method: TaskMethod.Update, params: { taskId, inputResponses } }, anyResult),
    cancel: (taskId) => client.request({ method: TaskMethod.Cancel, params: { taskId } }, anyResult),
    close: () => client.close(),
  };
}
