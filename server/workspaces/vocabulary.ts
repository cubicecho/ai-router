// The words of a workspace, as stored and served.

/** How a workspace's `/mcp/w/<workspace>` offers its tools. */
export const ToolMode = {
  /** Every tool, each as `<server>__<tool>` with its full schema. */
  List: 'list',
  /**
   * Three tools whatever the count: `search_tools` finds tools by what a task is about, `load_tools` gives their
   * schemas, and `call_tool` calls one by name. For a client that sends every listed schema with every request.
   */
  Loader: 'loader',
} as const;
export type ToolMode = (typeof ToolMode)[keyof typeof ToolMode];
