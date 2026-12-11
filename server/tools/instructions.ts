// What /mcp/w/<workspace> tells a client in `instructions`: each of the workspace's servers' own, under its name.

/** What heads the merged instructions, so a server's own words about its tools read with the door's names. */
const PREAMBLE =
  'This endpoint merges several MCP servers. Every tool name, prompt name and resource URI is prefixed with ' +
  "`<server>__`. Each section below is one server's own instructions; read the names in it as carrying that " +
  "section's prefix.";

/** One server's instructions, as it gave them. */
export interface ServerInstructions {
  /** The server's name, which namespaces what it offers. */
  server: string;
  instructions: string;
}

/**
 * Merges servers' instructions into one document: a `## <server>` section for each, ordered by name, so the same
 * servers always read the same.
 *
 * @param servers - The servers that gave instructions; a blank one is left out.
 * @returns The preamble and the sections, each server's text verbatim, or undefined when none had anything to say.
 */
export function mergeInstructions(servers: readonly ServerInstructions[]): string | undefined {
  const sections = servers
    .filter(({ instructions }) => instructions.trim() !== '')
    // By code point, not locale, so the order is the same on every machine. Server names are unique.
    .sort((a, b) => (a.server < b.server ? -1 : 1))
    .map(({ server, instructions }) => `## ${server}\n\n${instructions}`);
  if (sections.length === 0) {
    return undefined;
  }
  return [PREAMBLE, ...sections].join('\n\n');
}
