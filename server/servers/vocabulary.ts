// The words of an MCP server, as stored and served.

/** How the app reaches a server. */
export const ServerKind = {
  /** Over HTTP, at its URL. */
  Url: 'url',
  /** A command the app starts, spoken to over stdio. */
  Command: 'command',
} as const;
export type ServerKind = (typeof ServerKind)[keyof typeof ServerKind];

/** What a server is doing in the app's pool now. Computed, never stored. */
export const ServerState = {
  /** Not connected: never needed yet, stopped for idleness, or restarted and not needed since. */
  Stopped: 'stopped',
  /** Connecting: a command's child starting, or a url's handshake. */
  Starting: 'starting',
  /** Connected and offering its tools. */
  Running: 'running',
  /** Its last connect failed or its child crashed; a later request tries again. */
  Error: 'error',
} as const;
export type ServerState = (typeof ServerState)[keyof typeof ServerState];
