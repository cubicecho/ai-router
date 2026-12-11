import { errorMessage } from '@cubicecho/server-kit/graphql';
import { eq, sql } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { usage } from '../db/tables/usage.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { utcDay } from './day.ts';
import type { ReportedUsage } from './reader.ts';

/** One answered `/v1` call, as it is counted. */
export interface AnsweredCall {
  providerId: string;
  /** The model as the provider names it. */
  model: string;
  /** The slug of the workspace the call came through (`/v1/w/<slug>`); null for a call on `/v1` itself. */
  workspaceSlug: string | null;
  /** The token counts the answer reported; null when it reported none. */
  reported: ReportedUsage | null;
}

/** Adds answered calls to the usage counts, off the answer's path. */
export interface UsageLog {
  /** Counts one call, under today. Never throws, and nothing waits for it: a write that fails is logged and lost. */
  record: (call: AnsweredCall) => void;
  /** Waits for the writes in progress: at shutdown, so the last calls are counted, and in tests. */
  settle: () => Promise<void>;
}

/**
 * Builds the usage log.
 *
 * @param db - Where the counts are kept.
 * @param now - Tells the time; a test passes its own clock.
 * @returns The log, with nothing being written.
 */
export function createUsageLog(db: DB, now: () => Date = () => new Date()): UsageLog {
  const writes = new Set<Promise<void>>();

  const write = async ({ providerId, model, workspaceSlug, reported }: AnsweredCall): Promise<void> => {
    const workspaceId = workspaceSlug === null ? null : await findWorkspaceId(db, workspaceSlug);
    const inputTokens = reported?.inputTokens ?? 0;
    const outputTokens = reported?.outputTokens ?? 0;
    await db
      .insert(usage)
      .values({ day: utcDay(now()), providerId, model, workspaceId, requests: 1, inputTokens, outputTokens })
      .onConflictDoUpdate({
        target: [usage.providerId, usage.model, usage.day, usage.workspaceId],
        set: {
          requests: sql`${usage.requests} + 1`,
          inputTokens: sql`${usage.inputTokens} + ${inputTokens}`,
          outputTokens: sql`${usage.outputTokens} + ${outputTokens}`,
        },
      });
  };

  const record = (call: AnsweredCall): void => {
    const written: Promise<void> = write(call)
      .catch((error: unknown) => console.warn(`[usage] a /v1 call was not counted: ${errorMessage(error)}`))
      .finally(() => writes.delete(written));
    writes.add(written);
  };

  const settle = async (): Promise<void> => {
    await Promise.all(writes);
  };

  return { record, settle };
}

/**
 * Finds a workspace's id by its slug.
 *
 * @param db - The database.
 * @param slug - The slug a call came through.
 * @returns The id; null when no workspace has the slug (renamed or deleted), so the call counts with no workspace.
 */
async function findWorkspaceId(db: DB, slug: string): Promise<string | null> {
  const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug));
  return workspace?.id ?? null;
}
