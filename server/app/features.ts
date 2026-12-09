import { HttpStatus } from '@cubicecho/server-kit/http';
import { isNull, sql } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import type { DB } from '../db/client.ts';
import { runs } from '../db/tables/runs.ts';
import { settings } from '../db/tables/settings.ts';
import type { Feature } from './vocabulary.ts';

/** Which parts of the app are on. */
export type Features = Readonly<Record<Feature, boolean>>;

/** Every part on: a fresh install, and what tests run with. */
export const ALL_FEATURES_ON: Features = Object.freeze({ models: true, tools: true, agents: true });

/** The switches as this process holds them: read by every gated door, written through by `setFeatures`. */
export interface FeatureSwitches {
  /** What is on now. */
  current: () => Features;
  /** Replaces what is on. Only `saveFeatures` calls it, once the row is written. */
  replace: (next: Features) => void;
}

/**
 * Holds the switches in memory.
 *
 * @param [initial] - What is on at the start; every part when left out.
 * @returns The holder.
 */
export function createFeatureSwitches(initial: Features = ALL_FEATURES_ON): FeatureSwitches {
  let features = initial;
  return {
    current: () => features,
    replace: (next) => {
      features = Object.freeze({ ...next });
    },
  };
}

/**
 * Says what is wrong with a set of switches.
 *
 * @param features - The set asked for.
 * @returns Why it can't be had, or null when it can.
 */
export function featureRuleBroken({ models, tools, agents }: Features): string | null {
  const isAllOff = !models && !tools && !agents;
  if (isAllOff) {
    return 'Keep at least one part on.';
  }
  const lacksWhatAgentsNeed = agents && !(models && tools);
  if (lacksWhatAgentsNeed) {
    return 'Agents need models and tools: turn both on, or turn agents off.';
  }
  return null;
}

/**
 * Reads the switches from the settings row. A database with no row yet has every part on.
 *
 * @param db - The migrated database.
 * @returns What is on.
 */
export async function loadFeatures(db: DB): Promise<Features> {
  const [row] = await db
    .select({ models: settings.modelsEnabled, tools: settings.toolsEnabled, agents: settings.agentsEnabled })
    .from(settings)
    .limit(1);
  return row ?? ALL_FEATURES_ON;
}

/**
 * Counts the runs still open: their `ended_at` is null.
 *
 * @param db - The database.
 * @returns How many.
 */
export async function countOpenRuns(db: DB): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(runs).where(isNull(runs.endedAt));
  return row?.count ?? 0;
}

/**
 * Writes the switches to the settings row, making it when there is none, then to the holder.
 *
 * @param db - The database.
 * @param switches - The holder the doors read.
 * @param next - What is to be on, already checked by {@link featureRuleBroken}.
 * @returns What is on now.
 */
export async function saveFeatures(db: DB, switches: FeatureSwitches, next: Features): Promise<Features> {
  const columns = { modelsEnabled: next.models, toolsEnabled: next.tools, agentsEnabled: next.agents };
  await db
    .insert(settings)
    .values(columns)
    .onConflictDoUpdate({ target: settings.singleton, set: { ...columns, updatedAt: new Date() } });
  switches.replace(next);
  return switches.current();
}

/**
 * Answers 404 in front of a door while its part is off. The door stays mounted, so turning the part on is immediate.
 *
 * @param switches - The holder.
 * @param feature - The door's part.
 * @returns The middleware.
 */
export function featureGate(switches: FeatureSwitches, feature: Feature): RequestHandler {
  return (_request, response, next) => {
    const isOff = !switches.current()[feature];
    if (isOff) {
      response.status(HttpStatus.NotFound).json({ error: `The ${feature} part of this app is off.` });
      return;
    }
    next();
  };
}
