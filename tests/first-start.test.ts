import { count, eq } from 'drizzle-orm';
import { settings } from '../server/db/tables/settings.ts';
import { spaces } from '../server/db/tables/spaces.ts';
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

  it('makes the default space on an empty database', async () => {
    const { madeDefaultSpace } = await firstStart(db, TEST_SECRET_KEY);
    const rows = await db.select().from(spaces);
    expect(madeDefaultSpace).toBe(true);
    expect(rows.map((row) => row.slug)).toEqual([FIRST_START_DEFAULTS.defaultSpaceSlug]);
  });

  it('makes no second default space on the next start', async () => {
    await firstStart(db, TEST_SECRET_KEY);
    const { madeDefaultSpace } = await firstStart(db, TEST_SECRET_KEY);
    const [{ total }] = await db.select({ total: count() }).from(spaces);
    expect(madeDefaultSpace).toBe(false);
    expect(total).toBe(1);
  });

  it('makes no default space when another space exists', async () => {
    await db.insert(spaces).values({ slug: 'work', name: 'Work' });
    const { madeDefaultSpace } = await firstStart(db, TEST_SECRET_KEY);
    const rows = await db.select().from(spaces).where(eq(spaces.slug, FIRST_START_DEFAULTS.defaultSpaceSlug));
    expect(madeDefaultSpace).toBe(false);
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
