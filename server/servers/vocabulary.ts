// The words of an MCP server, as stored and served.

/** How the app reaches a server. */
export const ServerKind = {
  /** Over HTTP, at its URL. */
  Url: 'url',
  /** A command the app starts, spoken to over stdio. */
  Command: 'command',
} as const;
export type ServerKind = (typeof ServerKind)[keyof typeof ServerKind];
