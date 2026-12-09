import { asc, desc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { tasks } from '../db/tables/tasks.ts';
import { workspaceRunners } from '../db/tables/workspace-runners.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { isUuid } from '../workers/uuid.ts';

// The agents: a workspace's tools plus one of its runners, named `<workspace>/<runner>`. The bare `<workspace>` is its
// default runner. Derived from `workspace_runners`, never stored.

/** What separates an agent's workspace from its runner in its name: `home/qwen3`. */
const SEPARATOR = '/';

/** An agent, as `/agents/models` lists it. */
export interface Agent {
  /** What a caller sends as `model`: `<workspace>`, or `<workspace>/<runner>`. */
  name: string;
  workspaceId: string;
  workspaceSlug: string;
  /** The runner a task gets: null for the bare `<workspace>`, which runs on the workspace's default. */
  runnerId: string | null;
  /** The name of the runner it runs on: for the bare `<workspace>`, its default's (else its first's). */
  runner: string;
  /** The harness and model it runs on: for the bare `<workspace>`, its default runner's (else its first's). */
  harness: string;
  model: string;
}

/** A runner as the catalogue reads it. */
interface RunnerRow {
  id: string;
  workspaceId: string;
  workspaceSlug: string;
  name: string;
  harness: string;
  model: string;
}

/**
 * Reads runners with their workspaces, each workspace's default (else its first) first.
 *
 * @param db - The database.
 * @param [workspaceSlug] - Only this workspace's.
 * @returns The runners, by workspace slug.
 */
async function readRunners(db: DB, workspaceSlug?: string): Promise<RunnerRow[]> {
  return db
    .select({
      id: workspaceRunners.id,
      workspaceId: workspaces.id,
      workspaceSlug: workspaces.slug,
      name: workspaceRunners.name,
      harness: workspaceRunners.harness,
      model: workspaceRunners.model,
    })
    .from(workspaceRunners)
    .innerJoin(workspaces, eq(workspaces.id, workspaceRunners.workspaceId))
    .where(workspaceSlug === undefined ? undefined : eq(workspaces.slug, workspaceSlug))
    .orderBy(
      asc(workspaces.slug),
      desc(workspaceRunners.isDefault),
      asc(workspaceRunners.createdAt),
      asc(workspaceRunners.id),
    );
}

/**
 * Builds the agents of one workspace's runners: the bare workspace first, then each runner by name.
 *
 * @param runners - The workspace's runners, its default (else its first) first.
 * @returns The agents; none for a workspace with no runners, whose tasks nothing could claim.
 */
function agentsOf(runners: readonly RunnerRow[]): Agent[] {
  const [first] = runners;
  if (first === undefined) {
    return [];
  }
  const bare: Agent = { ...agentOf(first), name: first.workspaceSlug, runnerId: null };
  const named = runners.map(agentOf).sort((a, b) => a.name.localeCompare(b.name));
  return [bare, ...named];
}

/**
 * The agent of one runner.
 *
 * @param runner - The runner.
 * @returns Its agent, `<workspace>/<runner>`.
 */
function agentOf(runner: RunnerRow): Agent {
  return {
    name: `${runner.workspaceSlug}${SEPARATOR}${runner.name}`,
    workspaceId: runner.workspaceId,
    workspaceSlug: runner.workspaceSlug,
    runnerId: runner.id,
    runner: runner.name,
    harness: runner.harness,
    model: runner.model,
  };
}

/**
 * Lists every agent: per workspace with runners, the bare workspace, then each of its runners.
 *
 * @param db - The database.
 * @returns The agents, by workspace slug.
 */
export async function listAgents(db: DB): Promise<Agent[]> {
  const runners = await readRunners(db);
  const bySlug = new Map<string, RunnerRow[]>();
  for (const runner of runners) {
    bySlug.set(runner.workspaceSlug, [...(bySlug.get(runner.workspaceSlug) ?? []), runner]);
  }
  return [...bySlug.values()].flatMap(agentsOf);
}

/**
 * Finds a task, with the name of the agent it runs as.
 *
 * @param db - The database.
 * @param taskId - The task; anything but a UUID finds none.
 * @returns Its id, workspace and agent name (`<workspace>/<runner>`, or `<workspace>` on the default), or undefined.
 */
export async function findAgentTask(
  db: DB,
  taskId: string,
): Promise<{ id: string; workspaceId: string; agent: string } | undefined> {
  if (!isUuid(taskId)) {
    return undefined;
  }
  const [row] = await db
    .select({ id: tasks.id, workspaceId: tasks.workspaceId, slug: workspaces.slug, runner: workspaceRunners.name })
    .from(tasks)
    .innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId))
    .leftJoin(workspaceRunners, eq(workspaceRunners.id, tasks.runnerId))
    .where(eq(tasks.id, taskId));
  if (row === undefined) {
    return undefined;
  }
  const agent = row.runner === null ? row.slug : `${row.slug}${SEPARATOR}${row.runner}`;
  return { id: row.id, workspaceId: row.workspaceId, agent };
}

/**
 * Finds the agent a name means.
 *
 * @param db - The database.
 * @param name - `<workspace>` or `<workspace>/<runner>`. A runner's name may itself hold a `/`.
 * @returns The agent, or undefined when the workspace or the runner doesn't exist, or the workspace has no runners.
 */
export async function findAgent(db: DB, name: string): Promise<Agent | undefined> {
  const cut = name.indexOf(SEPARATOR);
  const slug = cut === -1 ? name : name.slice(0, cut);
  const agents = agentsOf(await readRunners(db, slug));
  return agents.find((agent) => agent.name === name);
}
