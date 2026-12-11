/**
 * The `agent-core` harness: a child process that runs one assignment with agent-core's loop and exits.
 *
 * @remarks
 * Run with `fork`. It hears `start` and `input` over IPC, and answers with its events and one `finish`. Models are the
 * workspace's own (`assignment.modelsUrl`), and tools are the workspace's MCP door (`assignment.mcpUrl`) and the
 * worker's own servers, which the worker hands over in `start`.
 */

import {
  errorMessage,
  failedRun,
  type LoopUsage,
  type RunEvent,
  type RunEventInput,
  runAgentLoop,
} from '@cubicecho/agent-core';
import type { McpServerConfig } from '@cubicecho/agent-mcp-pool';
import { type Assignment, type ChatMessage, type RunFinish, RunOutcome, type RunUsage } from '../../protocol/worker.ts';
import { AGENT_CORE_HARNESS_DEFAULTS } from '../defaults.ts';
import { workerVersion } from '../version.ts';
import { type FromChild, FromChildType, ToChildType, toChildSchema } from './ipc.ts';
import { connectLocalTools, joinTools } from './local-tools.ts';
import { connectWorkspaceTools, type OnQuestion, type ToolSet } from './workspace-tools.ts';

/** Why the loop was stopped when a server asked a person something. */
const ASKED_A_PERSON = 'a tool asked a person';
/** What a server's question is answered with: the run ends and the person answers in the task instead. */
const CANCELLED_QUESTION = { action: 'cancel' } as const;

const { maxToolIterations, maxRetries, maxTokens, temperature, mcpConnectTimeoutMs } = AGENT_CORE_HARNESS_DEFAULTS;

/** Steering text not yet taken into the conversation. */
const inbox: string[] = [];
let isStarted = false;

/**
 * Sends one message to the worker.
 *
 * @param message - The message.
 * @returns Resolves once it is handed to the IPC channel.
 */
function tell(message: FromChild): Promise<void> {
  return new Promise((resolve) => {
    process.send?.(message, undefined, {}, () => resolve());
  });
}

/**
 * Takes every steering text waiting, as one user message.
 *
 * @returns The message, or undefined when none is waiting.
 */
function takeInput(): { role: 'user'; content: string } | undefined {
  if (inbox.length === 0) {
    return undefined;
  }
  // Several go as one message: some chat templates refuse two user messages in a row.
  return { role: 'user', content: inbox.splice(0).join('\n\n') };
}

/**
 * Reports one loop event, without the run id and sequence the app gives it.
 *
 * @param event - The event, as the loop stamped it or not.
 */
function report(event: RunEvent | RunEventInput): void {
  if ('seq' in event) {
    const { runId: _runId, seq: _seq, ...input } = event;
    void tell({ type: FromChildType.Event, event: input });
    return;
  }
  void tell({ type: FromChildType.Event, event });
}

/**
 * Adds two usages.
 *
 * @param a - One, or nothing.
 * @param b - The other.
 * @returns The sums of the counts.
 */
function addUsage(a: RunUsage | undefined, b: LoopUsage): RunUsage {
  return {
    promptTokens: (a?.promptTokens ?? 0) + b.promptTokens,
    completionTokens: (a?.completionTokens ?? 0) + b.completionTokens,
    totalTokens: (a?.totalTokens ?? 0) + b.totalTokens,
    cachedTokens: (a?.cachedTokens ?? 0) + b.cachedTokens,
  };
}

/**
 * Runs an assignment to its end.
 *
 * @param assignment - What to run.
 * @param localServers - The worker's own servers.
 * @returns How it ended. Never rejects.
 *
 * @remarks
 * Steering text that arrives after the loop answered starts another exchange in the same run, on the same transcript.
 */
async function execute(assignment: Assignment, localServers: McpServerConfig[]): Promise<RunFinish> {
  const stopping = new AbortController();
  let question: string | undefined;
  const onQuestion: OnQuestion = (params) => {
    question ??= params.message;
    stopping.abort(new Error(ASKED_A_PERSON));
    return CANCELLED_QUESTION;
  };
  const connecting = { version: workerVersion(), timeoutMs: mcpConnectTimeoutMs, onQuestion };
  let workspaceTools: ToolSet;
  try {
    workspaceTools = await connectWorkspaceTools(assignment.mcpUrl, connecting);
  } catch (error) {
    const reason = `could not reach the workspace's tools at ${assignment.mcpUrl}: ${errorMessage(error)}`;
    return { outcome: RunOutcome.Failed, error: reason, messages: [] };
  }
  const tools = joinTools(workspaceTools, await connectLocalTools(localServers, connecting));
  const given = assignment.messages.length;
  let messages: ChatMessage[] = assignment.messages;
  let usage: RunUsage | undefined;
  try {
    for (;;) {
      const result = await runAgentLoop({
        config: {
          baseUrl: assignment.modelsUrl,
          apiKey: '',
          model: assignment.model,
          maxTokens,
          temperature,
          maxToolIterations,
          maxRetries,
        },
        ...(assignment.systemPrompt === null ? {} : { systemPrompt: assignment.systemPrompt }),
        messages,
        tools: tools.tools,
        dispatch: (call, signal) => tools.call(call.name, call.args, signal),
        takeInput,
        signal: stopping.signal,
        session: assignment.runId,
        onEvent: report,
      });
      usage = addUsage(usage, result.usage);
      const input = takeInput();
      if (input === undefined) {
        return { outcome: RunOutcome.Idle, messages: result.messages.slice(given), usage };
      }
      messages = [...result.messages, input];
    }
  } catch (error) {
    const run = failedRun(error);
    const added = run?.messages.slice(given) ?? [];
    const spent = run === undefined ? usage : addUsage(usage, run.usage);
    const withUsage = spent === undefined ? {} : { usage: spent };
    if (question !== undefined) {
      const asked: ChatMessage = { role: 'assistant', content: question };
      return { outcome: RunOutcome.NeedsYou, messages: [...added, asked], ...withUsage };
    }
    return { outcome: RunOutcome.Failed, error: errorMessage(error), messages: added, ...withUsage };
  } finally {
    await tools.close();
  }
}

/**
 * Runs the assignment, reports how it ended, and exits.
 *
 * @param assignment - What to run.
 * @param localServers - The worker's own servers.
 */
async function start(assignment: Assignment, localServers: McpServerConfig[]): Promise<void> {
  const finish = await execute(assignment, localServers);
  await tell({ type: FromChildType.Finish, finish });
  process.exit(0);
}

process.on('message', (raw: unknown) => {
  const parsed = toChildSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn('[ai-router-worker] the harness ignored a message it could not read');
    return;
  }
  const message = parsed.data;
  if (message.type === ToChildType.Input) {
    inbox.push(message.text);
    return;
  }
  if (isStarted) {
    return;
  }
  isStarted = true;
  void start(message.assignment, message.localServers);
});

// The worker went away: nothing would hear this run's end.
process.on('disconnect', () => process.exit(1));
