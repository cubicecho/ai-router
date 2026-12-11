import { badInput } from '@cubicecho/server-kit/graphql';
import { and, asc, desc, eq, gte, type SQL } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { providers } from '../db/tables/providers.ts';
import { usage } from '../db/tables/usage.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { USAGE_DEFAULTS } from '../defaults.ts';
import { firstDayOf } from './day.ts';

/** One day's counts for one provider, model and workspace, as `usageReport` answers them. */
export interface UsageTotal {
  /** The day, in UTC, as `YYYY-MM-DD`. */
  day: string;
  providerId: string;
  providerName: string;
  /** The model as the provider names it. */
  model: string;
  /** Null for calls on `/v1` itself. */
  workspaceId: string | null;
  workspaceSlug: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

/** Which counts `resetUsage` deletes: all of them, or only one provider's or one workspace's. */
export interface UsageFilter {
  providerId?: string | null;
  workspaceId?: string | null;
}

/**
 * Reads the counts of the last days, newest first.
 *
 * @param db - The database.
 * @param days - How many days, today included: 1 to `USAGE_DEFAULTS.maxReportDays`.
 * @param now - The moment now.
 * @returns One total per day, provider, model and workspace, newest day first, then by provider name, model and slug.
 * @throws BAD_USER_INPUT for a number of days out of range.
 */
export async function readUsageReport(db: DB, days: number, now: Date = new Date()): Promise<UsageTotal[]> {
  const { maxReportDays } = USAGE_DEFAULTS;
  const isInRange = Number.isInteger(days) && days >= 1 && days <= maxReportDays;
  if (!isInRange) {
    throw badInput(`A usage report covers 1 to ${maxReportDays} days.`);
  }
  return db
    .select({
      day: usage.day,
      providerId: usage.providerId,
      providerName: providers.name,
      model: usage.model,
      workspaceId: usage.workspaceId,
      workspaceSlug: workspaces.slug,
      requests: usage.requests,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    })
    .from(usage)
    .innerJoin(providers, eq(providers.id, usage.providerId))
    .leftJoin(workspaces, eq(workspaces.id, usage.workspaceId))
    .where(gte(usage.day, firstDayOf(now, days)))
    .orderBy(desc(usage.day), asc(providers.name), asc(usage.model), asc(workspaces.slug));
}

/**
 * Deletes counts.
 *
 * @param db - The database.
 * @param filter - Only one provider's, only one workspace's, or both; neither deletes every count.
 * @returns How many rows (days of one provider, model and workspace) were deleted.
 */
export async function resetUsage(db: DB, { providerId, workspaceId }: UsageFilter): Promise<number> {
  const conditions: SQL[] = [];
  if (providerId != null) {
    conditions.push(eq(usage.providerId, providerId));
  }
  if (workspaceId != null) {
    conditions.push(eq(usage.workspaceId, workspaceId));
  }
  const deleted = await db
    .delete(usage)
    .where(and(...conditions))
    .returning({ day: usage.day });
  return deleted.length;
}
