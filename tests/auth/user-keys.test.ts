import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Auth } from '../../server/auth/better-auth.ts';
import { readCaller, readWorkerCaller, readWorkspaceCaller } from '../../server/auth/caller.ts';
import { USER_KEY_PREFIX } from '../../server/auth/keys.ts';
import { CALLER_USER, type UserCaller } from '../../server/core/context.ts';
import { KEY_DEFAULTS } from '../../server/core/defaults.ts';
import { ErrorCode } from '../../server/core/errors.ts';
import { apikeys, users } from '../../server/db/schema.ts';
import { loadSnapshot } from '../../server/db/snapshot.ts';
import { Role } from '../../server/db/tables/users.ts';
import {
  closeTestDb,
  createClient,
  createSessionToken,
  createTestAuth,
  createTestDb,
  createUser,
  resetTestDb,
  type TestDb,
} from '../helpers.ts';

const CREATE = `mutation ($name: String!, $expiresInDays: Int) {
  createUserKey(name: $name, expiresInDays: $expiresInDays) { secret key { id name start expiresAt lastUsedAt } }
}`;
const LIST = 'query ($userId: UUID) { userKeys(userId: $userId) { id name start } }';
const REVOKE = 'mutation ($id: UUID!) { revokeUserKey(id: $id) }';
const ME = '{ me { id role } }';
const YESTERDAY = new Date(Date.now() - 86_400_000);

let db: TestDb;
let auth: Auth;

/**
 * Reads the caller a set of headers makes, against the database as it is now.
 *
 * @param headers - The request's headers.
 * @returns The caller, or null.
 */
async function callerFor(headers: Record<string, string>) {
  return readCaller({ auth, snapshot: await loadSnapshot(db), now: new Date() }, new Headers(headers));
}

/**
 * Makes a key on a person's session.
 *
 * @param owner - The person.
 * @returns The key's id, and its secret.
 */
async function makeKey(owner: UserCaller): Promise<{ id: string; secret: string }> {
  const { createUserKey } = await createClient(db, owner).expectOk(CREATE, { name: 'laptop' });
  return { id: createUserKey.key.id, secret: createUserKey.secret };
}

/**
 * Builds a client whose requests carry a key.
 *
 * @param secret - The key.
 * @returns The client, as /graphql would make it from that header.
 */
async function keyClient(secret: string) {
  const headers = { authorization: `Bearer ${secret}` };
  return createClient(db, await callerFor(headers), { headers: new Headers(headers) });
}

beforeAll(async () => {
  db = await createTestDb();
  auth = createTestAuth(db);
});

afterAll(() => closeTestDb(db));

beforeEach(async () => {
  await resetTestDb(db);
});

describe('a user key as a credential', () => {
  it.each([Role.Admin, Role.User])('reads its owner with the role %s, sent either way', async (role) => {
    const owner = await createUser(db, 'ada@example.com', role);
    const { id, secret } = await makeKey(owner);
    const expected = { kind: CALLER_USER, userId: owner.userId, role, keyId: id };
    expect(secret.startsWith(USER_KEY_PREFIX)).toBe(true);
    expect(await callerFor({ authorization: `Bearer ${secret}` })).toEqual(expected);
    expect(await callerFor({ 'x-api-key': secret })).toEqual(expected);
  });

  it('follows a role change from the next request', async () => {
    const owner = await createUser(db, 'ada@example.com', Role.Admin);
    const { secret } = await makeKey(owner);
    await db.update(users).set({ role: Role.User }).where(eq(users.id, owner.userId));
    expect(await callerFor({ authorization: `Bearer ${secret}` })).toMatchObject({ role: Role.User });
  });

  it('does what its owner may on the API', async () => {
    const admin = await createUser(db, 'ada@example.com', Role.Admin);
    const bob = await createUser(db, 'bob@example.com');
    const client = await keyClient((await makeKey(admin)).secret);
    expect((await client.expectOk(ME)).me).toEqual({ id: admin.userId, role: Role.Admin });
    const setRole = 'mutation ($id: UUID!) { setUserRole(id: $id, role: admin) { role } }';
    expect((await client.expectOk(setRole, { id: bob.userId })).setUserRole.role).toBe(Role.Admin);
  });

  it('is refused an admin field when its owner is a user', async () => {
    const bob = await createUser(db, 'bob@example.com');
    const client = await keyClient((await makeKey(bob)).secret);
    const remove = 'mutation ($id: UUID!) { deleteUser(id: $id) }';
    expect((await client.expectError(remove, { id: bob.userId })).code).toBe(ErrorCode.Forbidden);
  });

  it('is nobody once revoked, expired, unknown, or its owner is gone', async () => {
    const owner = await createUser(db, 'ada@example.com');
    const revoked = await makeKey(owner);
    const expired = await makeKey(owner);
    const orphaned = await makeKey(owner);
    await createClient(db, owner).expectOk(REVOKE, { id: revoked.id });
    await db.update(apikeys).set({ expiresAt: YESTERDAY }).where(eq(apikeys.id, expired.id));
    expect(await callerFor({ authorization: `Bearer ${revoked.secret}` })).toBeNull();
    expect(await callerFor({ authorization: `Bearer ${expired.secret}` })).toBeNull();
    expect(await callerFor({ authorization: `Bearer ${USER_KEY_PREFIX}${'a'.repeat(64)}` })).toBeNull();
    await db.delete(users).where(eq(users.id, owner.userId));
    expect(await callerFor({ authorization: `Bearer ${orphaned.secret}` })).toBeNull();
  });

  it('is never read by the apps’ or workers’ doors', async () => {
    const { secret } = await makeKey(await createUser(db, 'ada@example.com', Role.Admin));
    const headers = new Headers({ authorization: `Bearer ${secret}` });
    const snapshot = await loadSnapshot(db);
    expect(readWorkspaceCaller(snapshot, headers, new Date())).toBeNull();
    expect(readWorkerCaller(snapshot, headers)).toBeNull();
  });
});

describe('what a user key never does', () => {
  it.each([
    'mutation { createUserKey(name: "next") { secret } }',
    'mutation { revokeUserKey(id: "01a232ce-f737-71bb-bbed-f508100805d4") }',
    'mutation { createWorkspaceKey(workspaceId: "01a232ce-f737-71bb-bbed-f508100805d4", name: "a") { secret } }',
    'mutation { revokeWorkspaceKey(id: "01a232ce-f737-71bb-bbed-f508100805d4") }',
    'mutation { createWorker(name: "gpu") { secret } }',
    'mutation { rotateWorkerKey(id: "01a232ce-f737-71bb-bbed-f508100805d4") { secret } }',
    'mutation { pairSso(setupUrl: "https://sso.example.com") { source } }',
    'mutation { unpairSso { source } }',
    'mutation { signOut { success } }',
    'mutation { revokeSessions { status } }',
    '{ listSessions { token } }',
    '{ getSession { session { token } } }',
  ])('is refused %s, even an admin’s', async (operation) => {
    const admin = await createUser(db, 'ada@example.com', Role.Admin);
    await createSessionToken(auth, admin.userId);
    const client = await keyClient((await makeKey(admin)).secret);
    expect((await client.expectError(operation)).code).toBe(ErrorCode.Forbidden);
  });

  it('never makes a session through better-auth itself', async () => {
    const { secret } = await makeKey(await createUser(db, 'ada@example.com', Role.Admin));
    const headers = new Headers({ authorization: `Bearer ${secret}`, 'x-api-key': secret });
    expect(await auth.api.getSession({ headers })).toBeNull();
    await expect(auth.api.listSessions({ headers })).rejects.toThrow();
    await expect(auth.api.createApiKey({ headers, body: { name: 'next' } })).rejects.toThrow();
  });
});

describe('managing user keys', () => {
  it('shows the secret once, keeping only its hash and its start', async () => {
    const owner = await createUser(db, 'ada@example.com');
    const { secret } = await makeKey(owner);
    const listed = await createClient(db, owner).expectOk(LIST);
    const [row] = await db.select().from(apikeys);
    expect(secret.startsWith(listed.userKeys[0].start)).toBe(true);
    expect(listed.userKeys[0].start).toHaveLength(USER_KEY_PREFIX.length + KEY_DEFAULTS.visibleChars);
    expect(JSON.stringify(listed)).not.toContain(secret);
    expect(JSON.stringify(listed)).not.toContain(row?.key);
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it.each([1, KEY_DEFAULTS.maxExpiryDays])('makes a key that lasts %j days', async (expiresInDays) => {
    const owner = await createUser(db, 'ada@example.com');
    const { createUserKey } = await createClient(db, owner).expectOk(CREATE, { name: 'ci', expiresInDays });
    expect(createUserKey.key.expiresAt).not.toBeNull();
  });

  it.each([0, -1, KEY_DEFAULTS.maxExpiryDays + 1])('refuses an expiry of %j days', async (expiresInDays) => {
    const owner = await createUser(db, 'ada@example.com');
    const { code } = await createClient(db, owner).expectError(CREATE, { name: 'ci', expiresInDays });
    expect(code).toBe(ErrorCode.BadUserInput);
  });

  it('keeps another person’s keys from a user, and lets an admin list and revoke them', async () => {
    const ada = await createUser(db, 'ada@example.com');
    const bob = createClient(db, await createUser(db, 'bob@example.com'));
    const admin = createClient(db, await createUser(db, 'admin@example.com', Role.Admin));
    const { id } = await makeKey(ada);
    expect((await bob.expectOk(LIST)).userKeys).toEqual([]);
    expect((await bob.expectError(LIST, { userId: ada.userId })).code).toBe(ErrorCode.Forbidden);
    expect((await bob.expectError(REVOKE, { id })).code).toBe(ErrorCode.NotFound);
    expect((await admin.expectOk(LIST, { userId: ada.userId })).userKeys).toHaveLength(1);
    expect(await admin.expectOk(REVOKE, { id })).toEqual({ revokeUserKey: true });
  });
});
