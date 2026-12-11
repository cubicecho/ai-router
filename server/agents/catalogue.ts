import { and, asc, eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { tasks } from '../db/tables/tasks.ts';
import { workspaceRunners } from '../db/tables/workspace-runners.ts';
import { workspaces } from '../db/tables/workspaces.ts';
import { isUuid } from '../workers/uuid.ts';

// The agents: a workspace's tools plus one of its runners, named `<workspace>/<runner>`. Derived from
// `workspace_runners`, never stored.

/** What separates an agent's workspace from its runner in its name: `home/qwen3`. */
const SEPARATOR = '/';

/** An agent, as `list_agents` lists it. */
export interface Agent {
  /** What a caller names it by in `run_agent`: `<workspace>/<runner>`. */
  name: string;
  workspaceId: string;
  workspaceSlug: string;
  /** The runner its tasks run on. */
  runnerId: string;
  /** The runner's name. */
  runner: string;
  /** The harness and model it runs on. */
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
 * Reads runners with their workspaces, by workspace slug, then runner name.
 *
 * @param db - The database.
 * @param [workspaceSlug] - Only this workspace's.
 * @param [runnerName] - Only the runner of this name.
 * @returns The runners, by workspace slug.
 */
async function readRunners(db: DB, workspaceSlug?: string, runnerName?: string): Promise<RunnerRow[]> {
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
    .where(
      and(
        workspaceSlug === undefined ? undefined : eq(workspaces.slug, workspaceSlug),
        runnerName === undefined ? undefined : eq(workspaceRunners.name, runnerName),
      ),
    )
    .orderBy(asc(workspaces.slug), asc(workspaceRunners.name));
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
 * Lists every agent: each workspace's runners, by workspace slug, then runner name.
 *
 * @param db - The database.
 * @returns The agents.
 */
export async function listAgents(db: DB): Promise<Agent[]> {
  return (await readRunners(db)).map(agentOf);
}

/**
 * Finds a task, with the name of the agent it runs as.
 *
 * @param db - The database.
 * @param taskId - The task; anything but a UUID finds none.
 * @returns Its id, workspace and agent name (`<workspace>/<runner>`, or the bare `<workspace>` once its runner was taken off), or undefined.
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
 * @param name - `<workspace>/<runner>`. A runner's name may itself hold a `/`.
 * @returns The agent, or undefined when there is no such workspace or runner.
 */
export async function findAgent(db: DB, name: string): Promise<Agent | undefined> {
  const cut = name.indexOf(SEPARATOR);
  if (cut === -1) {
    return undefined;
  }
  const [runner] = await readRunners(db, name.slice(0, cut), name.slice(cut + 1));
  return runner === undefined ? undefined : agentOf(runner);
}
