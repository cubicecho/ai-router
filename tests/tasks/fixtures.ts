import { createServer, type Server } from 'node:http';
import {
  type Assignment,
  type ChannelMessage,
  channelMessageSchema,
  Harness,
  type Hello,
  type RunEventsBatch,
  type RunFinish,
  WORKER_DOORS,
} from '../../protocol/worker.ts';
import { createApp } from '../../server/app.ts';
import { providers } from '../../server/db/tables/providers.ts';
import { workspaceRunners } from '../../server/db/tables/workspace-runners.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import type { TaskSettings, WorkerSettings } from '../../server/defaults.ts';
import { createTaskRuntime, type TaskRuntime } from '../../server/tasks/runtime.ts';
import { createTestBox, portOf, type TestDb } from '../helpers.ts';

/** A test's app: listening, with its runtime. */
export interface TestApp {
  base: string;
  tasks: TaskRuntime;
  server: Server;
  close(): Promise<void>;
}

/**
 * Starts the app on a free port, with its public URL set to where it listens.
 *
 * @param db - The test database.
 * @param [settings] - Worker and task settings to change, such as a short grace.
 * @param [publicUrl] - Where runs reach models and tools, when not the app itself.
 * @returns The app.
 */
export async function startTestApp(
  db: TestDb,
  settings: { worker?: Partial<WorkerSettings>; task?: Partial<TaskSettings> } = {},
  publicUrl?: string,
): Promise<TestApp> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${portOf(server)}`;
  const tasks = createTaskRuntime({
    db,
    publicUrl: publicUrl ?? base,
    workerSettings: settings.worker ?? {},
    taskSettings: settings.task ?? {},
  });
  server.on('request', createApp({ db, box: createTestBox(), isProduction: true, tasks }));
  return {
    base,
    tasks,
    server,
    close: async () => {
      tasks.stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** A worker driven by hand, through the real doors. */
export interface FakeWorker {
  workerId: string;
  /** What its channel carried, in order. */
  messages: ChannelMessage[];
  /** Opens its channel; resolves once the app has it. */
  connect(): Promise<void>;
  /** Drops its channel. */
  disconnect(): void;
  claim(): Promise<Assignment | undefined>;
  events(runId: string, batch: RunEventsBatch): Promise<number>;
  finish(runId: string, finish: RunFinish): Promise<number>;
}

/**
 * A hello with the defaults a test changes as it needs.
 *
 * @param fields - What to change.
 * @returns The hello.
 */
export function helloOf(fields: Partial<Hello> = {}): Hello {
  return {
    name: 'worker-a',
    machine: 'machine-a',
    version: '0.0.0-test',
    harnesses: [{ name: Harness.AgentCore, models: [] }],
    workspaces: null,
    maxConcurrentRuns: 1,
    runs: [],
    localServers: [],
    ...fields,
  };
}

/**
 * Posts JSON to a door.
 *
 * @param url - The door.
 * @param body - The body.
 * @returns The response.
 */
export function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/**
 * Says hello as a worker.
 *
 * @param app - The app.
 * @param [fields] - What to change in the hello.
 * @returns The worker, its channel not yet open.
 */
export async function helloWorker(app: TestApp, fields: Partial<Hello> = {}): Promise<FakeWorker> {
  const answer = await post(`${app.base}${WORKER_DOORS.hello()}`, helloOf(fields));
  const { workerId } = (await answer.json()) as { workerId: string };
  const messages: ChannelMessage[] = [];
  let connection: AbortController | undefined;
  return {
    workerId,
    messages,
    connect: async () => {
      connection = new AbortController();
      const response = await fetch(`${app.base}${WORKER_DOORS.channel(workerId)}`, { signal: connection.signal });
      const body = response.body;
      if (body === null) {
        throw new Error('The channel has no body.');
      }
      void (async () => {
        let buffered = '';
        try {
          for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
            buffered += chunk;
            let end = buffered.indexOf('\n\n');
            while (end !== -1) {
              const event = buffered.slice(0, end);
              buffered = buffered.slice(end + 2);
              if (event.startsWith('data: ')) {
                messages.push(channelMessageSchema.parse(JSON.parse(event.slice('data: '.length))));
              }
              end = buffered.indexOf('\n\n');
            }
          }
        } catch {
          // Dropped on purpose.
        }
      })();
      await vi.waitFor(() => expect(app.tasks.workers.isOnline(workerId)).toBe(true));
    },
    disconnect: () => connection?.abort(),
    claim: async () => {
      const response = await post(`${app.base}${WORKER_DOORS.claim(workerId)}`, {});
      return response.status === 204 ? undefined : ((await response.json()) as Assignment);
    },
    events: async (runId, batch) => (await post(`${app.base}${WORKER_DOORS.events(runId)}`, batch)).status,
    finish: async (runId, finish) => (await post(`${app.base}${WORKER_DOORS.finish(runId)}`, finish)).status,
  };
}

/** What `seedWorkspace` made. */
export interface Seeded {
  workspaceId: string;
  providerId: string;
  /** The runner `model-1`. */
  runnerId: string;
}

/**
 * Makes a workspace with one provider and one runner on it, `model-1`, so a task in it runs on `agent-core` with
 * `prov-<slug>/model-1` when started on `runnerId`.
 *
 * @param db - The test database.
 * @param [slug] - The workspace's slug.
 * @returns The ids.
 */
export async function seedWorkspace(db: TestDb, slug = 'work'): Promise<Seeded> {
  const [workspace] = await db.insert(workspaces).values({ slug, name: slug }).returning();
  const [provider] = await db
    .insert(providers)
    .values({ name: `prov-${slug}`, baseUrl: 'http://127.0.0.1:1/v1' })
    .returning();
  if (workspace === undefined || provider === undefined) {
    throw new Error('Seeding wrote nothing.');
  }
  const [runner] = await db
    .insert(workspaceRunners)
    .values({
      workspaceId: workspace.id,
      name: 'model-1',
      harness: Harness.AgentCore,
      model: `${provider.name}/model-1`,
    })
    .returning({ id: workspaceRunners.id });
  if (runner === undefined) {
    throw new Error('Seeding wrote no runner.');
  }
  return { workspaceId: workspace.id, providerId: provider.id, runnerId: runner.id };
}

/**
 * Adds a runner to a workspace.
 *
 * @param db - The test database.
 * @param workspaceId - The workspace.
 * @param fields - Its name, harness, model, and any tie.
 * @returns Its id.
 */
export async function seedRunner(
  db: TestDb,
  workspaceId: string,
  fields: {
    name: string;
    harness?: Harness;
    model?: string;
    workerId?: string;
    machineId?: string;
  },
): Promise<string> {
  const [runner] = await db
    .insert(workspaceRunners)
    .values({ workspaceId, harness: Harness.AgentCore, model: 'model-x', ...fields })
    .returning({ id: workspaceRunners.id });
  if (runner === undefined) {
    throw new Error('Seeding wrote no runner.');
  }
  return runner.id;
}
