import { count, eq } from 'drizzle-orm';
import { settings } from '../server/db/tables/settings.ts';
import { workspaces } from '../server/db/tables/workspaces.ts';
import { FIRST_START_DEFAULTS } from '../server/defaults.ts';
import { firstStart } from '../server/first-start.ts';
import { closeTestDb, createTestDb, resetTestDb, TEST_SECRET_KEY, type TestDb } from './helpers.ts';

describe('firstStart', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));
  beforeEach(() => resetTestDb(db));

  it('makes the default workspace on an empty database', async () => {
    const { madeDefaultWorkspace } = await firstStart(db, TEST_SECRET_KEY);
    const rows = await db.select().from(workspaces);
    expect(madeDefaultWorkspace).toBe(true);
    expect(rows.map((row) => row.slug)).toEqual([FIRST_START_DEFAULTS.defaultWorkspaceSlug]);
  });

  it('makes no second default workspace on the next start', async () => {
    await firstStart(db, TEST_SECRET_KEY);
    const { madeDefaultWorkspace } = await firstStart(db, TEST_SECRET_KEY);
    const [{ total }] = await db.select({ total: count() }).from(workspaces);
    expect(madeDefaultWorkspace).toBe(false);
    expect(total).toBe(1);
  });

  it('makes no default workspace when another workspace exists', async () => {
    await db.insert(workspaces).values({ slug: 'work', name: 'Work' });
    const { madeDefaultWorkspace } = await firstStart(db, TEST_SECRET_KEY);
    const rows = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.slug, FIRST_START_DEFAULTS.defaultWorkspaceSlug));
    expect(madeDefaultWorkspace).toBe(false);
    expect(rows).toEqual([]);
  });

  it('keeps no sealing key when AI_ROUTER_SECRET_KEY is set', async () => {
    await firstStart(db, TEST_SECRET_KEY);
    expect(await db.select().from(settings)).toEqual([]);
  });

  it('makes a sealing key once and opens with it on the next start', async () => {
    const first = await firstStart(db, null);
    const sealed = first.box.seal('sk-provider');
    const second = await firstStart(db, null);
    expect(second.box.open(sealed)).toBe('sk-provider');
  });
});
