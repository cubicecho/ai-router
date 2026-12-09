import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Harness } from '../../protocol/worker.ts';
import type { DB, Transaction } from '../db/client.ts';
import { providers } from '../db/tables/providers.ts';
import { type WorkspaceRunner, workspaceRunners } from '../db/tables/workspace-runners.ts';
import { type Workspace, workspaces } from '../db/tables/workspaces.ts';

// A workspace's runners are the set of harness and model pairs picked for it. Setting them replaces the set, names each
// runner and marks the default.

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
  /** The default runner. Left out, the old default stays when it is still picked, else the first pick is it. */
  default?: RunnerPick | null;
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
 * Checks that each agent-core pick names a provider that exists. Its model is `<provider name>/<model>`, split at the
 * first slash as `/v1` splits it.
 *
 * @param tx - The transaction.
 * @param picks - The picks.
 * @throws BAD_USER_INPUT for a model that names no provider, or a provider that doesn't exist.
 */
async function checkProviders(tx: Transaction, picks: readonly CheckedPick[]): Promise<void> {
  const named = picks
    .filter(({ harness }) => harness === Harness.AgentCore)
    .map(({ model }) => {
      const slash = model.indexOf('/');
      if (slash <= 0 || slash === model.length - 1) {
        throw badInput(`An agent-core runner's model is <provider>/<model>, not "${model}".`);
      }
      return model.slice(0, slash);
    });
  if (named.length === 0) {
    return;
  }
  const names = [...new Set(named)];
  const rows = await tx.select({ name: providers.name }).from(providers).where(inArray(providers.name, names));
  const known = new Set(rows.map((row) => row.name));
  const unknown = names.find((name) => !known.has(name));
  if (unknown !== undefined) {
    throw badInput(`There is no provider named "${unknown}".`);
  }
}

/**
 * Which pick is the default.
 *
 * @param picks - The picks, each once.
 * @param asked - The default sent, if any.
 * @param existing - The workspace's runners before.
 * @returns The default's key, or null when there are no picks.
 * @throws BAD_USER_INPUT when the default sent is not one of the picks.
 */
function defaultKeyOf(
  picks: readonly CheckedPick[],
  asked: RunnerPick | null | undefined,
  existing: readonly WorkspaceRunner[],
): string | null {
  const keys = new Set(picks.map(keyOf));
  if (asked != null) {
    const key = keyOf({ harness: asked.harness, model: asked.model.trim() });
    if (!keys.has(key)) {
      throw badInput('The default runner must be one of the runners.');
    }
    return key;
  }
  const old = existing.find((row) => row.isDefault);
  if (old !== undefined && keys.has(keyOf(old))) {
    return keyOf(old);
  }
  const [first] = picks;
  return first === undefined ? null : keyOf(first);
}

/**
 * Replaces a workspace's runners with the picked set, in one transaction. A runner whose harness and model are picked
 * again keeps its id, so the tasks that name it keep it; the others are deleted, and their tasks name none. Each
 * runner is named from its model, and exactly one is the default (none when the set is empty).
 *
 * @param db - The database.
 * @param input - The workspace, the picks, and the default.
 * @returns The workspace.
 * @throws NOT_FOUND for an unknown workspace; BAD_USER_INPUT for an unknown harness or provider, an empty model, or a
 * default that isn't picked.
 */
export async function setWorkspaceRunners(db: DB, input: SetWorkspaceRunnersInput): Promise<Workspace> {
  const picks = checkedPicks(input.runners);
  return db.transaction(async (tx) => {
    const [workspace] = await tx.select().from(workspaces).where(eq(workspaces.slug, input.workspace)).for('update');
    if (workspace === undefined) {
      throw notFound(`There is no workspace "${input.workspace}".`);
    }
    await checkProviders(tx, picks);
    const existing = await tx
      .select()
      .from(workspaceRunners)
      .where(eq(workspaceRunners.workspaceId, workspace.id))
      .orderBy(workspaceRunners.createdAt, workspaceRunners.id);
    const defaultKey = defaultKeyOf(picks, input.default, existing);
    const pickKeys = new Set(picks.map(keyOf));
    // The first runner of each picked pair is kept; a repeat a hand-made set may hold goes with the rest.
    const kept = new Map<string, WorkspaceRunner>();
    for (const row of existing) {
      const key = keyOf(row);
      if (pickKeys.has(key) && !kept.has(key)) {
        kept.set(key, row);
      }
    }
    const keptIds = [...kept.values()].map((row) => row.id);
    const droppedIds = existing.map((row) => row.id).filter((id) => !keptIds.includes(id));
    if (droppedIds.length > 0) {
      await tx.delete(workspaceRunners).where(inArray(workspaceRunners.id, droppedIds));
    }
    if (keptIds.length > 0) {
      // Parked under their ids, so no new name or default meets an old one in the unique indexes on the way.
      await tx
        .update(workspaceRunners)
        .set({ name: sql`${workspaceRunners.id}::text`, isDefault: false })
        .where(and(eq(workspaceRunners.workspaceId, workspace.id), inArray(workspaceRunners.id, keptIds)));
    }
    const names = runnerNames(picks);
    for (const [index, pick] of picks.entries()) {
      const key = keyOf(pick);
      const values = { name: names[index] ?? pick.model, isDefault: key === defaultKey };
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
