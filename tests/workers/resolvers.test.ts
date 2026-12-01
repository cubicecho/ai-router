import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readWorkerCaller } from '../../server/auth/caller.ts';
import { hashKey, WORKER_KEY_PREFIX } from '../../server/auth/keys.ts';
import { ADMIN_ROLES } from '../../server/core/admin-roles.ts';
import { CALLER_RUN, CALLER_WORKER, type UserCaller } from '../../server/core/context.ts';
import { ErrorCode } from '../../server/core/errors.ts';
import { RunStatus, runs } from '../../server/db/tables/runs.ts';
import { LOCAL_WORKER_NAME, workers } from '../../server/db/tables/workers.ts';
import {
  closeTestDb,
  createClient,
  createTestDb,
  createUser,
  createWorkspaceWithKey,
  resetTestDb,
  type TestClient,
  type TestDb,
  workspaceCaller,
} from '../helpers.ts';

const CREATE = `mutation ($name: String!) {
  createWorker(name: $name) { secret worker { id name keyPrefix keySet createdAt lastSeenAt host version } }
}`;
const ROTATE = 'mutation ($id: UUID!) { rotateWorkerKey(id: $id) { secret worker { id keyPrefix } } }';
const DELETE = 'mutation ($id: UUID!) { deleteWorker(id: $id) }';
const SET_WORKERS = `mutation ($workspaceId: UUID!, $workerIds: [UUID!]!) {
  setWorkspaceWorkers(workspaceId: $workspaceId, workerIds: $workerIds) { id workers { worker { name } } }
}`;
const COPY = `mutation ($fromWorkspaceId: UUID!) {
  copyWorkspace(fromWorkspaceId: $fromWorkspaceId, slug: "copy", name: "Copy") { workers { worker { name } } }
}`;
/** Everything a person can read about workers, to scan for a key. */
const EVERYTHING = `{
  workers { id name keyPrefix keySet createdAt lastSeenAt host version creator { email } workspaces { workspace { slug } } runs { id } }
  workspaces { slug workers { worker { name keyPrefix keySet } } }
  runs { id worker { name keyPrefix } }
}`;

let db: TestDb;
let user: UserCaller;
let client: TestClient;
let localId: string;
let workspaceId: string;

/**
 * Makes a worker through the API, as a person would.
 *
 * @param name - Its name.
 * @returns Its id and its key.
 */
async function addWorker(name = 'gpu-box'): Promise<{ id: string; secret: string }> {
  const { createWorker } = await client.expectOk(CREATE, { name });
  return { id: createWorker.worker.id, secret: createWorker.secret };
}

/**
 * Reads the worker a key makes, against the client's snapshot.
 *
 * @param secret - The key.
 * @returns The worker caller, or null.
 */
function workerFrom(secret: string) {
  return readWorkerCaller(client.snapshot.current(), new Headers({ authorization: `Bearer ${secret}` }));
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(() => closeTestDb(db));

beforeEach(async () => {
  await resetTestDb(db);
  user = await createUser(db, 'ada@example.com');
  client = createClient(db, user);
  const [local] = await db.select({ id: workers.id }).from(workers).where(eq(workers.name, LOCAL_WORKER_NAME));
  localId = local?.id ?? '';
  ({ workspaceId } = await createWorkspaceWithKey(db, 'min-agent'));
});

describe('the local worker', () => {
  it('is on every router, with no key', async () => {
    const { workers: listed } = await client.expectOk('{ workers { id name keyPrefix keySet } }');
    expect(listed).toEqual([{ id: localId, name: LOCAL_WORKER_NAME, keyPrefix: null, keySet: false }]);
  });

  it('is taken by no other worker, and given no key', async () => {
    const { code } = await client.expectError(CREATE, { name: LOCAL_WORKER_NAME });
    expect(code).toBe(ErrorCode.BadUserInput);
    expect((await client.expectError(ROTATE, { id: localId })).code).toBe(ErrorCode.BadUserInput);
    const keyed = db.update(workers).set({ keyHash: 'x', keyPrefix: 'x' }).where(eq(workers.id, localId));
    await expect(keyed).rejects.toThrow();
    await expect(db.insert(workers).values({ name: 'keyless' })).rejects.toThrow();
  });

  it('cannot be deleted or renamed', async () => {
    expect((await client.expectError(DELETE, { id: localId })).code).toBe(ErrorCode.BadUserInput);
    const rename = 'mutation ($id: UUID!) { updateWorker(where: { id: { eq: $id } }, set: { name: "x" }) { id } }';
    expect((await client.expectError(rename, { id: localId })).message).toContain('Cannot query field');
    await expect(db.update(workers).set({ name: 'renamed' }).where(eq(workers.id, localId))).rejects.toThrow();
  });
});

describe('createWorker', () => {
  it('makes a worker whose key works at once, shown only in that answer', async () => {
    const { createWorker } = await client.expectOk(CREATE, { name: 'gpu-box' });
    const { secret, worker } = createWorker;
    expect(secret.startsWith(WORKER_KEY_PREFIX)).toBe(true);
    expect(secret.startsWith(worker.keyPrefix)).toBe(true);
    expect(worker).toMatchObject({ name: 'gpu-box', keySet: true, lastSeenAt: null, host: null, version: null });
    expect(workerFrom(secret)).toEqual({ kind: CALLER_WORKER, workerId: worker.id, name: 'gpu-box' });
    const [row] = await db.select().from(workers).where(eq(workers.id, worker.id));
    expect(row).toMatchObject({ keyHash: hashKey(secret), createdBy: user.userId });
  });

  it.each(['Bad Name', '', '-x'])('refuses the name %j', async (name) => {
    expect((await client.expectError(CREATE, { name })).code).toBe(ErrorCode.BadUserInput);
  });

  it('says a name is taken', async () => {
    await addWorker('gpu-box');
    const { code, message } = await client.expectError(CREATE, { name: 'gpu-box' });
    expect(code).toBe(ErrorCode.BadUserInput);
    expect(message).toContain('already exists');
  });

  it('never serves the key or its hash', async () => {
    const { id, secret } = await addWorker();
    await db.insert(runs).values({ workspaceName: 'min-agent', agentName: 'a', stream: false, workerId: id });
    await client.expectOk(SET_WORKERS, { workspaceId, workerIds: [id] });
    const answer = JSON.stringify(await client.expectOk(EVERYTHING));
    expect(answer).not.toContain(secret);
    expect(answer).not.toContain(hashKey(secret));
    expect((await client.expectError('{ workers { keyHash } }')).message).toContain('Cannot query field "keyHash"');
  });
});

describe('rotateWorkerKey', () => {
  it('gives a new key and refuses the old one from then on', async () => {
    const { id, secret } = await addWorker();
    const { rotateWorkerKey } = await client.expectOk(ROTATE, { id });
    expect(rotateWorkerKey.secret).not.toBe(secret);
    expect(workerFrom(secret)).toBeNull();
    expect(workerFrom(rotateWorkerKey.secret)).toMatchObject({ workerId: id });
  });

  it('answers NOT_FOUND for a worker that does not exist', async () => {
    const { code } = await client.expectError(ROTATE, { id: crypto.randomUUID() });
    expect(code).toBe(ErrorCode.NotFound);
  });
});

describe('deleteWorker', () => {
  it('removes a worker and its key, leaving its runs naming none', async () => {
    const { id, secret } = await addWorker();
    const [run] = await db
      .insert(runs)
      .values({
        workspaceName: 'min-agent',
        agentName: 'a',
        stream: false,
        workerId: id,
        status: RunStatus.Completed,
        finishedAt: new Date(),
      })
      .returning();
    expect(await client.expectOk(DELETE, { id })).toEqual({ deleteWorker: true });
    expect(workerFrom(secret)).toBeNull();
    const [kept] = await db
      .select({ workerId: runs.workerId })
      .from(runs)
      .where(eq(runs.id, run?.id ?? ''));
    expect(kept).toEqual({ workerId: null });
    expect(await client.expectOk(DELETE, { id })).toEqual({ deleteWorker: false });
  });

  it('is refused while a workspace runs on it', async () => {
    const { id } = await addWorker();
    await client.expectOk(SET_WORKERS, { workspaceId, workerIds: [id] });
    const { code, message } = await client.expectError(DELETE, { id });
    expect(code).toBe(ErrorCode.Conflict);
    expect(message).toContain('min-agent');
  });
});

describe('deleteWorker, with a run on it', () => {
  it.each([RunStatus.Running, RunStatus.Waiting])('is refused while the run is %s', async (status) => {
    const { id, secret } = await addWorker();
    const [run] = await db
      .insert(runs)
      .values({ workspaceName: 'min-agent', agentName: 'a', stream: false, workerId: id, status })
      .returning();
    const { code, message } = await client.expectError(DELETE, { id });
    expect(code).toBe(ErrorCode.Conflict);
    expect(message).toContain(run?.id);
    expect(workerFrom(secret)).toMatchObject({ workerId: id });
  });
});

describe("a workspace's workers", () => {
  /**
   * Sets the workspace's workers.
   *
   * @param workerIds - The workers.
   * @returns Their names as stored.
   */
  const setWorkers = async (workerIds: string[]): Promise<string[]> => {
    const { setWorkspaceWorkers } = await client.expectOk(SET_WORKERS, { workspaceId, workerIds });
    return setWorkspaceWorkers.workers.map((row: { worker: { name: string } }) => row.worker.name).sort();
  };
  /** The workers the workspace's runs may go to, as the snapshot has them. */
  const routed = () => client.snapshot.current().workspaces.get(workspaceId)?.workerIds;

  it('are local until some are set, and go into the snapshot by name', async () => {
    const pi = await addWorker('pi');
    const box = await addWorker('box');
    await client.snapshot.rebuild();
    expect(routed()).toEqual([null]);
    expect(await setWorkers([pi.id, localId, box.id])).toEqual(['box', 'local', 'pi']);
    expect(routed()).toEqual([box.id, null, pi.id]);
    // A set replaces the one before.
    expect(await setWorkers([pi.id])).toEqual(['pi']);
    expect(routed()).toEqual([pi.id]);
  });

  it('are stored as none for local alone, named or left out', async () => {
    const { id } = await addWorker();
    for (const workerIds of [[localId], []]) {
      await setWorkers([id]);
      expect(await setWorkers(workerIds)).toEqual([]);
      expect(routed()).toEqual([null]);
    }
  });

  it('are each kept once', async () => {
    const { id } = await addWorker();
    expect(await setWorkers([id, id])).toEqual(['gpu-box']);
  });

  it('answer NOT_FOUND for an unknown worker or workspace, changing nothing', async () => {
    const { id } = await addWorker();
    await setWorkers([id]);
    const unknownWorker = await client.expectError(SET_WORKERS, { workspaceId, workerIds: [crypto.randomUUID()] });
    expect(unknownWorker.code).toBe(ErrorCode.NotFound);
    expect(routed()).toEqual([id]);
    const unknownWorkspace = await client.expectError(SET_WORKERS, { workspaceId: crypto.randomUUID(), workerIds: [] });
    expect(unknownWorkspace.code).toBe(ErrorCode.NotFound);
  });

  it('have no generated writes', async () => {
    const create = 'mutation { createWorkspaceWorker(values: {}) { id } }';
    expect((await client.expectError(create)).message).toContain('Cannot query field');
    const update = 'mutation { deleteWorkspaceWorker(where: {}) { id } }';
    expect((await client.expectError(update)).message).toContain('Cannot query field');
  });

  it('are copied with the workspace', async () => {
    const { id } = await addWorker();
    await setWorkers([id, localId]);
    const { copyWorkspace } = await client.expectOk(COPY, { fromWorkspaceId: workspaceId });
    const names = copyWorkspace.workers.map((row: { worker: { name: string } }) => row.worker.name).sort();
    expect(names).toEqual(['gpu-box', 'local']);
  });

  it('go with the workspace when it is deleted', async () => {
    const { id } = await addWorker();
    await setWorkers([id]);
    await client.expectOk('mutation ($id: UUID!) { deleteWorkspace(where: { id: { eq: $id } }) { id } }', {
      id: workspaceId,
    });
    expect(await client.expectOk(DELETE, { id })).toEqual({ deleteWorker: true });
  });
});

describe('the limits of concurrent runs', () => {
  const LIMIT_WORKER = `mutation ($id: UUID!, $max: Int) {
    setWorkerMaxConcurrentRuns(id: $id, maxConcurrentRuns: $max) { id maxConcurrentRuns }
  }`;
  const LIMIT_WORKSPACE = `mutation ($id: UUID!, $max: Int) {
    updateWorkspace(where: { id: { eq: $id } }, set: { maxConcurrentRuns: $max }) { maxConcurrentRuns }
  }`;

  it('are set and cleared on a worker, local included, and go into the snapshot', async () => {
    const { id } = await addWorker();
    for (const workerId of [id, localId]) {
      const { setWorkerMaxConcurrentRuns } = await client.expectOk(LIMIT_WORKER, { id: workerId, max: 3 });
      expect(setWorkerMaxConcurrentRuns.maxConcurrentRuns).toBe(3);
      expect(client.snapshot.current().workers.get(workerId)?.maxConcurrentRuns).toBe(3);
      await client.expectOk(LIMIT_WORKER, { id: workerId, max: null });
      expect(client.snapshot.current().workers.get(workerId)?.maxConcurrentRuns).toBeNull();
    }
  });

  it('are set on a workspace, go into the snapshot, and are copied with it', async () => {
    const { updateWorkspace } = await client.expectOk(LIMIT_WORKSPACE, { id: workspaceId, max: 2 });
    expect(updateWorkspace.maxConcurrentRuns).toBe(2);
    expect(client.snapshot.current().workspaces.get(workspaceId)?.maxConcurrentRuns).toBe(2);
    const copy = `mutation ($id: UUID!) {
      copyWorkspace(fromWorkspaceId: $id, slug: "copy", name: "Copy") { maxConcurrentRuns }
    }`;
    expect((await client.expectOk(copy, { id: workspaceId })).copyWorkspace.maxConcurrentRuns).toBe(2);
  });

  it.each([0, -1])('refuse %d', async (max) => {
    const { id } = await addWorker();
    expect((await client.expectError(LIMIT_WORKER, { id, max })).code).toBe(ErrorCode.BadUserInput);
    expect((await client.expectError(LIMIT_WORKSPACE, { id: workspaceId, max })).code).toBe(ErrorCode.BadUserInput);
  });

  it('answer NOT_FOUND for a worker that does not exist', async () => {
    expect((await client.expectError(LIMIT_WORKER, { id: crypto.randomUUID(), max: 1 })).code).toBe(ErrorCode.NotFound);
  });
});

describe('who reaches workers', () => {
  it('is people only: a workspace key and an agent run with every role are refused', async () => {
    const { id } = await addWorker();
    const app = createClient(db, workspaceCaller(workspaceId, crypto.randomUUID()));
    const run = createClient(db, {
      kind: CALLER_RUN,
      runId: crypto.randomUUID(),
      workspaceId,
      agentId: crypto.randomUUID(),
      roles: ADMIN_ROLES,
      depth: 0,
    });
    const operations: [string, Record<string, unknown>][] = [
      ['{ workers { id } }', {}],
      ['{ runs { worker { id } } }', {}],
      [CREATE, { name: 'mine' }],
      [ROTATE, { id }],
      [DELETE, { id }],
      [SET_WORKERS, { workspaceId, workerIds: [id] }],
      ['{ workspaceWorkers { id } }', {}],
      ['mutation ($id: UUID!) { setWorkerMaxConcurrentRuns(id: $id, maxConcurrentRuns: 1) { id } }', { id }],
      [
        'mutation ($id: UUID!) { updateWorkspace(where: { id: { eq: $id } }, set: { maxConcurrentRuns: 9 }) { id } }',
        { id: workspaceId },
      ],
    ];
    await db
      .insert(runs)
      .values({ workspaceId, workspaceName: 'min-agent', agentName: 'a', stream: false, workerId: id });
    for (const caller of [app, run]) {
      for (const [query, variables] of operations) {
        expect((await caller.expectError(query, variables)).code, query).toBe(ErrorCode.Forbidden);
      }
    }
  });
});
