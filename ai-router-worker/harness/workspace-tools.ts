import type { AgentLoopOptions } from '@cubicecho/agent-core';
import {
  type CallToolResult,
  Client,
  type ElicitRequest,
  type ElicitResult,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';

/** The name the workspace's MCP door sees this client as. */
const CLIENT_NAME = '@cubicecho/ai-router-worker';
/** What the workspace's servers are told this client can do: hear a question, in form mode. */
const CLIENT_CAPABILITIES = { elicitation: { form: {} } };
/** A 2026-07-28 server is asked for first, and a 2025-era one falls back to the `initialize` handshake. */
const HTTP_NEGOTIATION = { mode: 'auto' } as const;
/** What a failed result that says nothing is reported as. */
const SILENT_FAILURE = 'The tool reported an error and said nothing more.';

/** A tool as the loop offers it to the model. */
export type LoopTool = NonNullable<AgentLoopOptions['tools']>[number];

/** Hears a server's question to a person, and answers it. */
export type OnQuestion = (params: ElicitRequest['params']) => ElicitResult;

/** Tools the loop is offered and calls: the workspace's, through its MCP door, or the worker's own. */
export interface ToolSet {
  /** Every tool, as the model is offered it. */
  tools: LoopTool[];
  /**
   * Calls one.
   *
   * @param name - The tool.
   * @param args - Its arguments.
   * @param signal - Stops the call.
   * @returns What the tool said, as the model reads it.
   * @throws When the tool reports an error, with its text.
   */
  call(name: string, args: Record<string, unknown>, signal: AbortSignal | undefined): Promise<string>;
  /**
   * Closes the connection.
   *
   * @returns Resolves once closed.
   */
  close(): Promise<void>;
}

/**
 * Connects to the workspace's MCP door and lists its tools.
 *
 * @param mcpUrl - The door: `<app>/mcp/w/<workspace>`.
 * @param options - Who answers a server's question, the client's version, and how long connecting may take.
 * @returns The tools.
 */
export async function connectWorkspaceTools(
  mcpUrl: string,
  options: { onQuestion: OnQuestion; version: string; timeoutMs: number },
): Promise<ToolSet> {
  const { onQuestion, version, timeoutMs } = options;
  const client = new Client(
    { name: CLIENT_NAME, version },
    { capabilities: CLIENT_CAPABILITIES, versionNegotiation: HTTP_NEGOTIATION },
  );
  client.setRequestHandler('elicitation/create', async (request) => onQuestion(request.params));
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl)), { timeout: timeoutMs });
  const tools: LoopTool[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor === undefined ? {} : { cursor }, { timeout: timeoutMs });
    for (const tool of page.tools) {
      tools.push({
        type: 'function',
        function: {
          name: tool.name,
          ...(tool.description === undefined ? {} : { description: tool.description }),
          parameters: tool.inputSchema,
        },
      });
    }
    cursor = page.nextCursor;
  } while (cursor !== undefined);

  return {
    tools,
    call: async (name, args, signal) => {
      const result = await client.callTool({ name, arguments: args }, signal === undefined ? {} : { signal });
      const text = resultText(result);
      if (result.isError === true) {
        throw new Error(text === '' ? SILENT_FAILURE : text);
      }
      return text;
    },
    close: () => client.close().catch(() => undefined),
  };
}

/**
 * Reads what a tool said, as the model reads it.
 *
 * @param result - What `tools/call` answered.
 * @returns The text blocks and embedded text resources joined, else the structured content as JSON, else empty.
 */
function resultText(result: CallToolResult): string {
  const parts = result.content.flatMap((block) => {
    if (block.type === 'text') {
      return [block.text];
    }
    if (block.type === 'resource' && 'text' in block.resource) {
      return [block.resource.text];
    }
    return [];
  });
  const text = parts.join('\n').trim();
  if (text !== '') {
    return text;
  }
  return result.structuredContent === undefined ? '' : JSON.stringify(result.structuredContent);
}
