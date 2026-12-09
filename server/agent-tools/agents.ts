import { and, asc, desc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { workspaceRunners } from '../db/tables/workspace-runners.ts';
import { workspaces } from '../db/tables/workspaces.ts';

// Agents: a workspace's tools plus one of its runners. Not stored: read from the workspaces' runners.

/** What joins a workspace's slug and a runner's name in an agent's name. */
export const AGENT_SEPARATOR = '/';

/** An agent as `list_agents` names it. */
export interface Agent {
  /** `<workspace>/<runner>`, or the bare `<workspace>` for its default runner. */
  name: string;
  /** The workspace's slug. */
  workspace: string;
  /** The runner it runs on: for a bare workspace, the one its tasks get. */
  runner: string;
  harness: string;
  model: string;
}

/** The agent a name picks: its workspace, and its runner (null for the workspace's default). */
export interface AgentTarget {
  workspaceId: string;
  workspaceSlug: string;
  runnerId: string | null;
}

/**
 * Every agent: per workspace that has runners, the bare workspace first (its default runner, else its first), then
 * one per runner by name.
 *
 * @param db - The database.
 * @returns The agents, by workspace slug.
 */
export async function listAgents(db: DB): Promise<Agent[]> {
  const rows = await db
    .select({
      workspace: workspaces.slug,
      runner: workspaceRunners.name,
      harness: workspaceRunners.harness,
      model: workspaceRunners.model,
    })
    .from(workspaceRunners)
    .innerJoin(workspaces, eq(workspaces.id, workspaceRunners.workspaceId))
    // The order the claim picks a task's runner in: the default, else the first made.
    .orderBy(
      asc(workspaces.slug),
      desc(workspaceRunners.isDefault),
      asc(workspaceRunners.createdAt),
      asc(workspaceRunners.id),
    );
  const agents: Agent[] = [];
  for (const slug of new Set(rows.map((row) => row.workspace))) {
    const own = rows.filter((row) => row.workspace === slug);
    const [picked] = own;
    if (picked !== undefined) {
      agents.push({ ...picked, name: slug });
    }
    const byName = [...own].sort((left, right) => left.runner.localeCompare(right.runner));
    agents.push(...byName.map((row) => ({ ...row, name: `${slug}${AGENT_SEPARATOR}${row.runner}` })));
  }
  return agents;
}

/**
 * Finds the agent a name picks. The workspace's slug is up to the first separator; a runner's name may hold more.
 *
 * @param db - The database.
 * @param name - `<workspace>` or `<workspace>/<runner>`.
 * @returns Its workspace and runner, or undefined when no workspace or runner has that name.
 */
export async function findAgent(db: DB, name: string): Promise<AgentTarget | undefined> {
  const cut = name.indexOf(AGENT_SEPARATOR);
  const isBare = cut === -1;
  const slug = isBare ? name : name.slice(0, cut);
  const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug));
  if (workspace === undefined) {
    return undefined;
  }
  if (isBare) {
    return { workspaceId: workspace.id, workspaceSlug: slug, runnerId: null };
  }
  const [runner] = await db
    .select({ id: workspaceRunners.id })
    .from(workspaceRunners)
    .where(and(eq(workspaceRunners.workspaceId, workspace.id), eq(workspaceRunners.name, name.slice(cut + 1))));
  return runner === undefined ? undefined : { workspaceId: workspace.id, workspaceSlug: slug, runnerId: runner.id };
}
