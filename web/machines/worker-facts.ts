/** A harness a worker offers, with the models it said it runs on it. */
export interface OfferedHarness {
  name: string;
  /** Empty means any model the workspace offers. */
  models: string[];
}

/**
 * Reads a worker's `harnesses` column.
 *
 * @param value - The JSON the worker said at hello: `[{ name, models }]`.
 * @returns The harnesses it could read; anything else is left out.
 */
export function harnessesOf(value: unknown): OfferedHarness[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null || !('name' in entry) || typeof entry.name !== 'string') {
      return [];
    }
    const models = 'models' in entry && Array.isArray(entry.models) ? entry.models : [];
    return [{ name: entry.name, models: models.filter((model): model is string => typeof model === 'string') }];
  });
}

/**
 * Says one harness and its models.
 *
 * @param harness - The harness.
 * @returns Such as "claude: sonnet, opus, haiku", or "agent-core: any model".
 */
export function harnessText(harness: OfferedHarness): string {
  const models = harness.models.length === 0 ? 'any model' : harness.models.join(', ');
  return `${harness.name}: ${models}`;
}

/**
 * Reads a worker's `workspaces` column.
 *
 * @param value - The JSON the worker said: a list of slugs, or null for any workspace.
 * @returns The slugs, or null for any workspace.
 */
export function workspacesOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((slug): slug is string => typeof slug === 'string');
}

/**
 * Reads a worker's `localServers` column.
 *
 * @param value - The JSON the worker said: the names of its own MCP servers.
 * @returns The names; anything else is left out.
 */
export function localServersOf(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((name): name is string => typeof name === 'string');
}

/** The ways to start a worker that the Machines page shows. */
export interface WorkerCommands {
  /** From an ai-router checkout. */
  checkout: string;
  /** In Docker, one container per worker. */
  docker: string;
}

/**
 * The commands that start a worker against this app.
 *
 * @param origin - Where the app is, as a worker reaches it: such as `http://ai-router.lan:3000`.
 * @returns The command for a checkout and the one for Docker.
 */
export function workerCommandsFor(origin: string): WorkerCommands {
  return {
    checkout: `AI_ROUTER_URL=${origin} npm run ai-router-worker`,
    docker: [
      'docker run -d --name ai-router-worker-1 \\',
      '  -v /etc/machine-id:/etc/machine-id:ro \\',
      '  -v "$PWD/work:/work" \\',
      `  -e AI_ROUTER_URL=${origin} \\`,
      '  -e WORKER_NAME=box-1 \\',
      '  -e WORKER_ROOT=/work \\',
      '  <image> npm run ai-router-worker',
    ].join('\n'),
  };
}
