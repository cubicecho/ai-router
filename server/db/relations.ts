import { defineRelations } from 'drizzle-orm';
import * as schema from './schema.ts';

/** Drizzle v2 relations. drizzle-graphql generates nested read fields from these; nested writes stay off. */
export const relations = defineRelations(schema, (relate) => ({
  servers: {
    workspaces: relate.many.workspaces({
      from: relate.servers.id.through(relate.workspaceServers.serverId),
      to: relate.workspaces.id.through(relate.workspaceServers.workspaceId),
    }),
  },
  workspaces: {
    servers: relate.many.servers({
      from: relate.workspaces.id.through(relate.workspaceServers.workspaceId),
      to: relate.servers.id.through(relate.workspaceServers.serverId),
    }),
    runners: relate.many.workspaceRunners(),
    workers: relate.many.workers({
      from: relate.workspaces.id.through(relate.workspaceWorkers.workspaceId),
      to: relate.workers.id.through(relate.workspaceWorkers.workerId),
    }),
    tasks: relate.many.tasks(),
  },
  workspaceRunners: {
    workspace: relate.one.workspaces({ from: relate.workspaceRunners.workspaceId, to: relate.workspaces.id }),
    worker: relate.one.workers({ from: relate.workspaceRunners.workerId, to: relate.workers.id }),
    machine: relate.one.machines({ from: relate.workspaceRunners.machineId, to: relate.machines.id }),
  },
  machines: {
    workers: relate.many.workers(),
  },
  workers: {
    machine: relate.one.machines({ from: relate.workers.machineId, to: relate.machines.id }),
    // The workspaces that list it. Its `workspaces` column is what it says it serves.
    listedInWorkspaces: relate.many.workspaces({
      from: relate.workers.id.through(relate.workspaceWorkers.workerId),
      to: relate.workspaces.id.through(relate.workspaceWorkers.workspaceId),
    }),
    runs: relate.many.runs(),
  },
  tasks: {
    workspace: relate.one.workspaces({ from: relate.tasks.workspaceId, to: relate.workspaces.id }),
    runner: relate.one.workspaceRunners({ from: relate.tasks.runnerId, to: relate.workspaceRunners.id }),
    messages: relate.many.taskMessages(),
    runs: relate.many.runs(),
  },
  taskMessages: {
    task: relate.one.tasks({ from: relate.taskMessages.taskId, to: relate.tasks.id }),
  },
  runs: {
    task: relate.one.tasks({ from: relate.runs.taskId, to: relate.tasks.id }),
    worker: relate.one.workers({ from: relate.runs.workerId, to: relate.workers.id }),
    events: relate.many.runEvents(),
  },
  pools: {
    targets: relate.many.poolTargets(),
  },
  poolTargets: {
    pool: relate.one.pools({ from: relate.poolTargets.poolId, to: relate.pools.id }),
    provider: relate.one.providers({ from: relate.poolTargets.providerId, to: relate.providers.id }),
  },
  runEvents: {
    run: relate.one.runs({ from: relate.runEvents.runId, to: relate.runs.id }),
  },
}));
