// The words of root `/mcp`: its tools, and MCP's Tasks extension as it serves it.

/** The Tasks extension's id, as `server/discover` advertises it and a client declares it in its capabilities. */
export const TASKS_EXTENSION_ID = 'io.modelcontextprotocol/tasks';

/** The tools root `/mcp` offers. */
export const AgentTool = {
  List: 'list_agents',
  Run: 'run_agent',
} as const;
export type AgentTool = (typeof AgentTool)[keyof typeof AgentTool];

/** The request methods the Tasks extension adds. */
export const TaskMethod = {
  Get: 'tasks/get',
  Update: 'tasks/update',
  Cancel: 'tasks/cancel',
} as const;
export type TaskMethod = (typeof TaskMethod)[keyof typeof TaskMethod];

/** Where an MCP task is, in the Tasks extension's words. */
export const McpTaskStatus = {
  /** Its ai-router task is queued or running. */
  Working: 'working',
  /** The agent asked something: `tasks/update` answers it. */
  InputRequired: 'input_required',
  /** A run ended it, with an answer or a failure (`isError`). */
  Completed: 'completed',
  /** It was stopped or closed before an answer. */
  Cancelled: 'cancelled',
} as const;
export type McpTaskStatus = (typeof McpTaskStatus)[keyof typeof McpTaskStatus];

/** What a person did with a form, as an elicitation's answer says. */
export const ElicitAction = {
  Accept: 'accept',
  Decline: 'decline',
  Cancel: 'cancel',
} as const;
export type ElicitAction = (typeof ElicitAction)[keyof typeof ElicitAction];
