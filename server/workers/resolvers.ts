import { parseOrThrow } from '@cubicecho/server-kit/graphql';
import { and, eq, inArray } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { requireUser } from '../auth/caller.ts';
import { mintKey, WORKER_KEY_PREFIX } from '../auth/keys.ts';
import type { Context } from '../core/context.ts';
import { badInput, conflict, notFound } from '../core/errors.ts';
import type { Transaction } from '../db/client.ts';
import { GOING, runs } from '../db/tables/runs.ts';
import { LOCAL_WORKER_NAME, type WorkerRow, workers } from '../db/tables/workers.ts';
import { workspaceWorkers } from '../db/tables/workspace-workers.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { objectType } from '../graphql/object-type.ts';
import { selectedId } from '../graphql/selected-id.ts';
import { workerInput, workerLimitInput } from './input.ts';
import { concurrentRunLimit } from './limits.ts';

const WORKERS_SDL = parse(`
  "A worker with a new key. The secret is in this answer and nowhere else, so show it to the person now."
  type CreatedWorkerKey {
    worker: Worker!
    "The whole key, for the worker to dial in with."
    secret: String!
  }

  extend type Worker {
    "Whether it can take runs now: its channel to the router is open. The local worker always can. Select id with it."
    online: Boolean!
    "The servers it offers its runs on its own machine, as it last said. None for local, or offline. Select id with it."
    localServers: [String!]!
    "The runs it is running now. Select id with it."
    concurrentRuns: Int!
    """
    The most runs it may run at once: the limit set, or the router's default, or less where its own machine holds it
    lower. Null for no limit, as local with none set. Select id with it.
    """
    concurrentRunLimit: Int
  }

  extend type Mutation {
    "Adds a remote worker, with its key. No workspace runs on it until one is set to."
    createWorker(name: String!): CreatedWorkerKey!
    "Gives a worker a new key. The old one stops working at once. The local worker has no key."
    rotateWorkerKey(id: UUID!): CreatedWorkerKey!
    """
    Sets how many runs a worker may run at once. Null for the router's default, or for no limit on the local worker.
    Runs already going carry on.
    """
    setWorkerMaxConcurrentRuns(id: UUID!, maxConcurrentRuns: Int): Worker!
    """
    Removes a worker. Refused while a workspace runs on it, while a run is running or waiting on it, and for the
    local worker. Its runs stay, naming none.
    True when there was such a worker.
    """
    deleteWorker(id: UUID!): Boolean!
  }
`);

/** What a person is told when they reach for the built-in worker's key, or try to delete it. */
const LOCAL_KEPT = `"${LOCAL_WORKER_NAME}" runs inside the router: it has no key, and it can't be deleted.`;

/**
 * Reads a remote worker for a change, refusing the built-in one.
 *
 * @param tx - The change's transaction.
 * @param id - The worker.
 * @returns Its row, or undefined for a worker that doesn't exist.
 * @throws BAD_USER_INPUT for `local`.
 */
async function remoteWorker(tx: Transaction, id: string): Promise<WorkerRow | undefined> {
  const [worker] = await tx.select().from(workers).where(eq(workers.id, id));
  if (worker?.name === LOCAL_WORKER_NAME) {
    throw badInput(LOCAL_KEPT);
  }
  return worker;
}

/**
 * Adds the worker fields CRUD can't express: whether a worker is online, the servers it offers and its runs, setting
 * its limit, making a worker with its key, rotating the key, and removing a worker. Workers have no generated writes, so `local` is never renamed
 * or deleted.
 *
 * @param schema - Schema to extend.
 * @returns The extended schema.
 */
export function applyWorkersExtension(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, WORKERS_SDL);
  const mutations = objectType(extended, 'Mutation').getFields();
  const workerFields = objectType(extended, 'Worker').getFields();

  workerFields.online.resolve = (parent: { id?: string }, _args: unknown, ctx: Context): boolean => {
    const id = selectedId(parent, 'worker', 'online');
    const isLocal = ctx.snapshot.current().workers.get(id)?.name === LOCAL_WORKER_NAME;
    return isLocal || ctx.runs.workers.registry.isOnline(id);
  };
  workerFields.localServers.resolve = (parent: { id?: string }, _args: unknown, ctx: Context): string[] =>
    ctx.runs.workers.registry.localServers(selectedId(parent, 'worker', 'localServers')).map((server) => server.name);

  workerFields.concurrentRuns.resolve = (parent: { id?: string }, _args: unknown, ctx: Context): number => {
    const id = selectedId(parent, 'worker', 'concurrentRuns');
    const isLocal = ctx.snapshot.current().workers.get(id)?.name === LOCAL_WORKER_NAME;
    return ctx.runs.workers.slots.inUse(isLocal ? null : id);
  };
  workerFields.concurrentRunLimit.resolve = (parent: { id?: string }, _args: unknown, ctx: Context): number | null => {
    const worker = ctx.snapshot.current().workers.get(selectedId(parent, 'worker', 'concurrentRunLimit'));
    const { registry, settings } = ctx.runs.workers;
    return worker === undefined ? null : concurrentRunLimit(worker, registry, settings);
  };

  mutations.setWorkerMaxConcurrentRuns.resolve = async (
    _parent: unknown,
    args: { id: string; maxConcurrentRuns?: number | null },
    ctx: Context,
  ) => {
    requireUser(ctx.caller);
    const { maxConcurrentRuns = null } = parseOrThrow(workerLimitInput, args);
    const [worker] = await ctx.db.update(workers).set({ maxConcurrentRuns }).where(eq(workers.id, args.id)).returning();
    if (worker === undefined) {
      throw notFound('Worker not found.');
    }
    // Before answering, so the next run is placed by it.
    await ctx.snapshot.rebuild();
    return worker;
  };

  mutations.createWorker.resolve = async (_parent: unknown, args: { name: string }, ctx: Context) => {
    const { userId } = requireUser(ctx.caller);
    const { name } = parseOrThrow(workerInput, args);
    const { secret, hash, start } = mintKey(WORKER_KEY_PREFIX);
    const worker = await ctx.db.transaction(async (tx) => {
      const [taken] = await tx.select({ id: workers.id }).from(workers).where(eq(workers.name, name));
      if (taken !== undefined) {
        throw badInput('A worker with that name already exists.');
      }
      const [created] = await tx
        .insert(workers)
        .values({ name, keyHash: hash, keyPrefix: start, createdBy: userId })
        .returning();
      return created;
    });
    // Before answering, so the worker can dial in at once.
    await ctx.snapshot.rebuild();
    return { worker, secret };
  };

  mutations.rotateWorkerKey.resolve = async (_parent: unknown, args: { id: string }, ctx: Context) => {
    requireUser(ctx.caller);
    const { secret, hash, start } = mintKey(WORKER_KEY_PREFIX);
    const worker = await ctx.db.transaction(async (tx) => {
      const existing = await remoteWorker(tx, args.id);
      if (existing === undefined) {
        throw notFound('Worker not found.');
      }
      const [rotated] = await tx
        .update(workers)
        .set({ keyHash: hash, keyPrefix: start })
        .where(eq(workers.id, args.id))
        .returning();
      return rotated;
    });
    // Before answering, so the old key is refused from the next request.
    await ctx.snapshot.rebuild();
    return { worker, secret };
  };

  mutations.deleteWorker.resolve = async (_parent: unknown, args: { id: string }, ctx: Context) => {
    requireUser(ctx.caller);
    const deleted = await ctx.db.transaction(async (tx) => {
      const existing = await remoteWorker(tx, args.id);
      if (existing === undefined) {
        return false;
      }
      const [placed] = await tx
        .select({ slug: workspaces.slug })
        .from(workspaceWorkers)
        .innerJoin(workspaces, eq(workspaces.id, workspaceWorkers.workspaceId))
        .where(eq(workspaceWorkers.workerId, args.id))
        .limit(1);
      if (placed !== undefined) {
        throw conflict(`Workspace "${placed.slug}" runs on this worker. Take the worker out of it first.`);
      }
      // Its runs stay and name no worker, so a waiting one would carry on inside the router.
      const [going] = await tx
        .select({ id: runs.id, status: runs.status })
        .from(runs)
        .where(and(eq(runs.workerId, args.id), inArray(runs.status, GOING)))
        .limit(1);
      if (going !== undefined) {
        throw conflict(`Run ${going.id} is ${going.status} on this worker. Let it end, or cancel it first.`);
      }
      await tx.delete(workers).where(eq(workers.id, args.id));
      return true;
    });
    await ctx.snapshot.rebuild();
    return deleted;
  };

  return extended;
}
