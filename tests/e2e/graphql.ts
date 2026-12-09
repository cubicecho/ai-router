// GraphQL over HTTP, as the web app sends it.

/**
 * Runs an operation on the app's `/graphql` and returns its data.
 *
 * @param base - The app's address.
 * @param query - The operation.
 * @param [variables] - Its variables.
 * @returns The data.
 * @throws When the answer has errors.
 */
// biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its own query asked for
export async function gql(base: string, query: string, variables: Record<string, unknown> = {}): Promise<any> {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const result = (await response.json()) as { data?: unknown; errors?: { message: string }[] };
  if (result.errors !== undefined && result.errors.length > 0) {
    throw new Error(`GraphQL refused: ${result.errors.map((error) => error.message).join('; ')}`);
  }
  return result.data;
}

/**
 * Makes a workspace, through the mutations the Settings pages use.
 *
 * @param base - The app's address.
 * @param slug - Its slug.
 * @returns Its id.
 */
export async function createWorkspace(base: string, slug: string): Promise<string> {
  const data = await gql(base, 'mutation($v: CreateWorkspaceInput!) { createWorkspace(values: $v) { id } }', {
    v: { slug, name: slug },
  });
  return data.createWorkspace.id;
}

/**
 * Sets a workspace's runners, as its Settings page does: the first is the default.
 *
 * @param base - The app's address.
 * @param workspace - The workspace's slug.
 * @param runners - Each runner's harness and model.
 */
export async function setRunners(
  base: string,
  workspace: string,
  runners: readonly { harness: string; model: string }[],
): Promise<void> {
  await gql(
    base,
    'mutation($s: String!, $r: [RunnerPick!]!) { setWorkspaceRunners(workspace: $s, runners: $r) { id } }',
    {
      s: workspace,
      r: runners,
    },
  );
}

/**
 * Starts a task.
 *
 * @param base - The app's address.
 * @param workspace - The workspace's slug.
 * @param message - Its first message.
 * @returns Its id.
 */
export async function startTask(base: string, workspace: string, message: string): Promise<string> {
  const data = await gql(base, 'mutation($s: String!, $m: String!) { startTask(workspace: $s, message: $m) { id } }', {
    s: workspace,
    m: message,
  });
  return data.startTask.id;
}

/**
 * Sends a message to a task.
 *
 * @param base - The app's address.
 * @param taskId - The task.
 * @param text - The message.
 */
export async function sendToTask(base: string, taskId: string, text: string): Promise<void> {
  await gql(base, 'mutation($t: ID!, $x: String!) { sendToTask(taskId: $t, text: $x) { id } }', { t: taskId, x: text });
}

/**
 * Closes a task, as its Done button does.
 *
 * @param base - The app's address.
 * @param taskId - The task.
 */
export async function closeTask(base: string, taskId: string): Promise<void> {
  await gql(base, 'mutation($t: ID!) { closeTask(taskId: $t) { id } }', { t: taskId });
}

/** A task as the Task page reads it. */
export interface TaskView {
  status: string;
  /** Each message: its role, and the rest of the OpenAI chat message as stored. */
  messages: { role: string; content: { content?: unknown } }[];
  runs: {
    id: string;
    status: string;
    harness: string;
    workerName: string;
    terminalOpen: boolean;
    events: { kind: string; data: unknown }[];
  }[];
}

/**
 * Reads a task, its messages and its runs' events, each in order.
 *
 * @param base - The app's address.
 * @param taskId - The task.
 * @returns The task.
 */
export async function readTask(base: string, taskId: string): Promise<TaskView> {
  const data = await gql(
    base,
    `query($id: UUID!) {
      task(where: { id: { eq: $id } }) {
        status
        messages(orderBy: { seq: { direction: asc, priority: 1 } }) { role content }
        runs(orderBy: { startedAt: { direction: asc, priority: 1 } }) {
          id status harness workerName terminalOpen
          events(orderBy: { seq: { direction: asc, priority: 1 } }) { kind data }
        }
      }
    }`,
    { id: taskId },
  );
  return data.task;
}

/**
 * Reads a task's messages as their roles and texts.
 *
 * @param task - The task.
 * @returns `[role, content]` per message.
 */
export function transcriptOf(task: TaskView): [string, unknown][] {
  return task.messages.map((message) => [message.role, message.content.content]);
}

/**
 * Waits for a task to reach a status.
 *
 * @param base - The app's address.
 * @param taskId - The task.
 * @param status - The status.
 * @param timeout - How long to wait.
 * @returns The task then.
 */
export async function taskReaches(base: string, taskId: string, status: string, timeout: number): Promise<TaskView> {
  return vi.waitFor(
    async () => {
      const task = await readTask(base, taskId);
      expect(task.status).toBe(status);
      return task;
    },
    { timeout, interval: 50 },
  );
}
