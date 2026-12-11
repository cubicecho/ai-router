import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Harness, ROUTER_MODEL_HARNESSES } from '../../protocol/worker.ts';
import type { DB, Transaction } from '../db/client.ts';
import { pools } from '../db/tables/pools.ts';
import { providers } from '../db/tables/providers.ts';
import { type WorkspaceRunner, workspaceRunners } from '../db/tables/workspace-runners.ts';
import { type Workspace, workspaces } from '../db/tables/workspaces.ts';

// A workspace's runners are the set of harness and model pairs picked for it. Setting them replaces the set and names
// each runner.

/** One harness and model picked for a workspace: a runner. */
export interface RunnerPick {
  harness: string;
  model: string;
}

/** `setWorkspaceRunners`'s arguments. */
export interface SetWorkspaceRunnersInput {
  /** The workspace's slug. */
  workspace: string;
  runners: readonly RunnerPick[];
}

/** A pick checked: a known harness and a trimmed model. */
interface CheckedPick {
  harness: Harness;
  model: string;
}

/**
 * Whether a word is a harness.
 *
 * @param word - The word sent.
 * @returns Whether it is one of `Harness`'s.
 */
function isHarness(word: string): word is Harness {
  return Object.values(Harness).some((harness) => harness === word);
}

/**
 * The key that tells one runner from another in a workspace: its harness and model.
 *
 * @param pick - The runner or pick.
 * @returns The key.
 */
function keyOf({ harness, model }: RunnerPick): string {
  return `${harness}\n${model}`;
}

/**
 * Checks the picks and drops repeats, keeping their order.
 *
 * @param picks - What was sent.
 * @returns The picks, each once.
 * @throws BAD_USER_INPUT for an unknown harness or an empty model.
 */
function checkedPicks(picks: readonly RunnerPick[]): CheckedPick[] {
  const seen = new Map<string, CheckedPick>();
  for (const pick of picks) {
    const model = pick.model.trim();
    if (!isHarness(pick.harness)) {
      throw badInput(`A runner runs on ${Object.values(Harness).join(' or ')}, not "${pick.harness}".`);
    }
    if (model === '') {
      throw badInput('A runner needs a model.');
    }
    seen.set(keyOf({ harness: pick.harness, model }), { harness: pick.harness, model });
  }
  return [...seen.values()];
}

/**
 * The part of a model a person calls it by: what follows its last slash (`ollama/qwen3:32b` is `qwen3:32b`).
 *
 * @param model - The model.
 * @returns Its short name.
 */
function shortNameOf(model: string): string {
  return model.slice(model.lastIndexOf('/') + 1);
}

/**
 * Names each runner: the model's short name, with the harness added where two share it, and the whole model where
 * that still isn't enough. A harness and a whole model are one pick's alone, so the names always come out unique.
 *
 * @param picks - The picks, each once.
 * @returns Their names, in the same order.
 */
export function runnerNames(picks: readonly RunnerPick[]): string[] {
  const shortNames = picks.map(({ model }) => shortNameOf(model));
  const isShared = (name: string, names: readonly string[]): boolean => names.indexOf(name) !== names.lastIndexOf(name);
  let names = picks.map(({ harness }, index) => {
    const short = shortNames[index] ?? '';
    return isShared(short, shortNames) ? `${harness}-${short}` : short;
  });
  let hasClash = true;
  while (hasClash) {
    const before = names;
    names = before.map((name, index) => {
      const pick = picks[index];
      return pick !== undefined && isShared(name, before) ? `${pick.harness}-${pick.model}` : name;
    });
    hasClash = names.some((name, index) => name !== before[index]);
  }
  return names;
}

/**
 * Checks that the names a set of new picks refer to are of rows that exist and are on.
 *
 * @param names - The names the picks refer to.
 * @param rows - The rows found by those names, with whether each is on.
 * @param what - What the rows are, for the message: `provider` or `pool`.
 * @param picked - What turning one on lets a person pick, for the message.
 * @throws BAD_USER_INPUT for a name no row has, or a row that is off.
 */
function checkNamed(
  names: readonly string[],
  rows: readonly { name: string; enabled: boolean }[],
  what: string,
  picked: string,
): void {
  const enabledByName = new Map(rows.map((row) => [row.name, row.enabled]));
  const unknown = names.find((name) => !enabledByName.has(name));
  if (unknown !== undefined) {
    throw badInput(`There is no ${what} named "${unknown}".`);
  }
  const off = names.find((name) => enabledByName.get(name) === false);
  if (off !== undefined) {
    throw badInput(`The ${what} "${off}" is turned off: turn it on to pick ${picked}.`);
  }
}

/**
 * Checks that each new pick on a harness that calls `/v1` (agent-core, opencode) names a provider or a pool that exists
 * and is on. Its model is `<provider name>/<model>`, split at the first slash as `/v1` splits it, or a pool's name,
 * which has no slash. A runner kept from before is not checked, so turning a provider or a pool off never stops a
 * workspace from saving its other runners.
 *
 * @param tx - The transaction.
 * @param picks - The new picks.
 * @throws BAD_USER_INPUT for a model that names neither, or a provider or pool that doesn't exist or is off.
 */
async function checkRouterModels(tx: Transaction, picks: readonly CheckedPick[]): Promise<void> {
  const providerNames = new Set<string>();
  const poolNames = new Set<string>();
  for (const { harness, model } of picks) {
    if (!ROUTER_MODEL_HARNESSES.includes(harness)) {
      continue;
    }
    const slash = model.indexOf('/');
    if (slash < 0) {
      poolNames.add(model);
      continue;
    }
    if (slash === 0 || slash === model.length - 1) {
      throw badInput(`A runner on ${harness} names its model <provider>/<model> or a pool, not "${model}".`);
    }
    providerNames.add(model.slice(0, slash));
  }
  if (providerNames.size > 0) {
    const names = [...providerNames];
    const rows = await tx
      .select({ name: providers.name, enabled: providers.enabled })
      .from(providers)
      .where(inArray(providers.name, names));
    checkNamed(names, rows, 'provider', 'its models');
  }
  if (poolNames.size > 0) {
    const names = [...poolNames];
    const rows = await tx
      .select({ name: pools.name, enabled: pools.enabled })
      .from(pools)
      .where(inArray(pools.name, names));
    checkNamed(names, rows, 'pool', 'it');
  }
}

/**
 * Replaces a workspace's runners with the picked set, in one transaction. A runner whose harness and model are picked
 * again keeps its id, so the tasks that name it keep it; the others are deleted, and their tasks name none. Each
 * runner is named from its model.
 *
 * @param db - The database.
 * @param input - The workspace and the picks.
 * @returns The workspace.
 * @throws NOT_FOUND for an unknown workspace; BAD_USER_INPUT for an unknown harness, an unknown provider or pool or one
 *   that is off for a new pick, or an empty model.
 */
export async function setWorkspaceRunners(db: DB, input: SetWorkspaceRunnersInput): Promise<Workspace> {
  const picks = checkedPicks(input.runners);
  return db.transaction(async (tx) => {
    const [workspace] = await tx.select().from(workspaces).where(eq(workspaces.slug, input.workspace)).for('update');
    if (workspace === undefined) {
      throw notFound(`There is no workspace "${input.workspace}".`);
    }
    const existing = await tx
      .select()
      .from(workspaceRunners)
      .where(eq(workspaceRunners.workspaceId, workspace.id))
      .orderBy(workspaceRunners.createdAt, workspaceRunners.id);
    const pickKeys = new Set(picks.map(keyOf));
    // The first runner of each picked pair is kept; a repeat a hand-made set may hold goes with the rest.
    const kept = new Map<string, WorkspaceRunner>();
    for (const row of existing) {
      const key = keyOf(row);
      if (pickKeys.has(key) && !kept.has(key)) {
        kept.set(key, row);
      }
    }
    await checkRouterModels(
      tx,
      picks.filter((pick) => !kept.has(keyOf(pick))),
    );
    const keptIds = [...kept.values()].map((row) => row.id);
    const droppedIds = existing.map((row) => row.id).filter((id) => !keptIds.includes(id));
    if (droppedIds.length > 0) {
      await tx.delete(workspaceRunners).where(inArray(workspaceRunners.id, droppedIds));
    }
    if (keptIds.length > 0) {
      // Parked under their ids, so no new name meets an old one in the unique indexes on the way.
      await tx
        .update(workspaceRunners)
        .set({ name: sql`${workspaceRunners.id}::text` })
        .where(and(eq(workspaceRunners.workspaceId, workspace.id), inArray(workspaceRunners.id, keptIds)));
    }
    const names = runnerNames(picks);
    for (const [index, pick] of picks.entries()) {
      const key = keyOf(pick);
      const values = { name: names[index] ?? pick.model };
      const row = kept.get(key);
      if (row === undefined) {
        await tx.insert(workspaceRunners).values({ ...values, ...pick, workspaceId: workspace.id });
      } else {
        await tx
          .update(workspaceRunners)
          .set({ ...values, workerId: null, machineId: null, updatedAt: new Date() })
          .where(eq(workspaceRunners.id, row.id));
      }
    }
    return workspace;
  });
}
