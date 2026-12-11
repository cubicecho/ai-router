import { ErrorCode } from '@cubicecho/server-kit/graphql';
import { providers } from '../../server/db/tables/providers.ts';
import { usage } from '../../server/db/tables/usage.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { USAGE_DEFAULTS } from '../../server/defaults.ts';
import { firstDayOf, utcDay } from '../../server/usage/day.ts';
import { createClient, type TestClient } from '../graphql-client.ts';
import { closeTestDb, createTestBox, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';

const REPORT = `
  query ($days: Int) {
    usageReport(days: $days) { day providerName model workspaceSlug requests inputTokens outputTokens }
  }
`;
const RESET = `
  mutation ($providerId: UUID, $workspaceId: UUID) {
    resetUsage(providerId: $providerId, workspaceId: $workspaceId)
  }
`;

describe('usage over GraphQL', () => {
  const box = createTestBox();
  let db: TestDb;
  let client: TestClient;
  let providerId: string;
  let workspaceId: string;
  const today = utcDay(new Date());
  const longAgo = firstDayOf(new Date(), USAGE_DEFAULTS.reportDays + 1);

  beforeAll(async () => {
    db = await createTestDb();
    client = createClient(db, box);
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    const [provider] = await db.insert(providers).values({ name: 'ollama', baseUrl: 'http://o/v1' }).returning();
    const [workspace] = await db.insert(workspaces).values({ slug: 'work', name: 'Work' }).returning();
    providerId = provider?.id ?? '';
    workspaceId = workspace?.id ?? '';
    const counts = { providerId, model: 'qwen3', requests: 2, inputTokens: 10, outputTokens: 4 };
    await db.insert(usage).values([
      { ...counts, day: today, workspaceId },
      { ...counts, day: today, workspaceId: null },
      { ...counts, day: longAgo, workspaceId: null },
    ]);
  });

  it('reports the last 30 days by day, provider, model and workspace', async () => {
    const { usageReport } = await client.expectOk(REPORT);
    const row = { day: today, providerName: 'ollama', model: 'qwen3', requests: 2, inputTokens: 10, outputTokens: 4 };
    expect(usageReport).toEqual([
      { ...row, workspaceSlug: 'work' },
      { ...row, workspaceSlug: null },
    ]);
  });

  it('reports further back when asked', async () => {
    const { usageReport } = await client.expectOk(REPORT, { days: USAGE_DEFAULTS.reportDays + 1 });
    expect(usageReport.map(({ day }: { day: string }) => day)).toEqual([today, today, longAgo]);
  });

  it('refuses a number of days out of range', async () => {
    const refused = await client.expectError(REPORT, { days: 0 });
    expect(refused.code).toBe(ErrorCode.BadUserInput);
  });

  it("resets a workspace's counts, then every count", async () => {
    expect(await client.expectOk(RESET, { workspaceId })).toEqual({ resetUsage: 1 });
    expect(await client.expectOk(RESET, { providerId })).toEqual({ resetUsage: 2 });
    expect(await db.select().from(usage)).toEqual([]);
  });

  it('resets every count when given no filter', async () => {
    expect(await client.expectOk(RESET)).toEqual({ resetUsage: 3 });
  });
});
