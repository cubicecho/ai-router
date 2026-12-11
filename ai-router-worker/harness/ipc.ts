/**
 * What the worker and a run's child say over the child's IPC channel.
 *
 * @remarks
 * The worker sends `start` once, then any `input`. The child sends its events as they happen, then one `finish`, and
 * exits.
 */
import { type McpServerConfig, validateServerConfig } from '@cubicecho/agent-mcp-pool/servers';
import { z } from 'zod';
import { assignmentSchema, runEventInputSchema, runFinishSchema } from '../../protocol/worker.ts';

/** What the worker tells a child. */
export const ToChildType = {
  /** Run this assignment. */
  Start: 'start',
  /** Steering text: join the conversation at the next turn. */
  Input: 'input',
} as const;

/** What a child tells the worker. */
export const FromChildType = {
  /** One of the run's events. */
  Event: 'event',
  /** How the run ended. The child exits after it. */
  Finish: 'finish',
} as const;

/** One of the worker's own MCP servers, as the worker read it from `WORKER_SERVERS`. */
const localServerSchema = z.custom<McpServerConfig>((value) => validateServerConfig(value).length === 0, {
  message: 'Expected an MCP server row agent-mcp-pool can dial.',
});

export const toChildSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal(ToChildType.Start),
    assignment: assignmentSchema,
    /** The worker's own servers, offered beside the workspace's tools. */
    localServers: z.array(localServerSchema),
  }),
  z.object({ type: z.literal(ToChildType.Input), text: z.string() }),
]);
export type ToChild = z.infer<typeof toChildSchema>;

export const fromChildSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal(FromChildType.Event), event: runEventInputSchema }),
  z.object({ type: z.literal(FromChildType.Finish), finish: runFinishSchema }),
]);
export type FromChild = z.infer<typeof fromChildSchema>;
