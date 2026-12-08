import { defineRelations } from 'drizzle-orm';
import * as schema from './schema.ts';

/** Drizzle v2 relations. drizzle-graphql generates nested read fields from these; nested writes stay off. */
export const relations = defineRelations(schema, (relate) => ({
  providers: {
    spaceModels: relate.many.spaceModels(),
  },
  servers: {
    spaces: relate.many.spaces({
      from: relate.servers.id.through(relate.spaceServers.serverId),
      to: relate.spaces.id.through(relate.spaceServers.spaceId),
    }),
  },
  spaces: {
    models: relate.many.spaceModels(),
    servers: relate.many.servers({
      from: relate.spaces.id.through(relate.spaceServers.spaceId),
      to: relate.servers.id.through(relate.spaceServers.serverId),
    }),
    runners: relate.many.spaceRunners(),
    workers: relate.many.workers({
      from: relate.spaces.id.through(relate.spaceWorkers.spaceId),
      to: relate.workers.id.through(relate.spaceWorkers.workerId),
    }),
    tasks: relate.many.tasks(),
  },
  spaceModels: {
    space: relate.one.spaces({ from: relate.spaceModels.spaceId, to: relate.spaces.id }),
    provider: relate.one.providers({ from: relate.spaceModels.providerId, to: relate.providers.id }),
  },
  spaceRunners: {
    space: relate.one.spaces({ from: relate.spaceRunners.spaceId, to: relate.spaces.id }),
    worker: relate.one.workers({ from: relate.spaceRunners.workerId, to: relate.workers.id }),
    machine: relate.one.machines({ from: relate.spaceRunners.machineId, to: relate.machines.id }),
  },
  machines: {
    workers: relate.many.workers(),
  },
  workers: {
    machine: relate.one.machines({ from: relate.workers.machineId, to: relate.machines.id }),
    // The spaces that list it. Its `spaces` column is what it says it serves.
    listedInSpaces: relate.many.spaces({
      from: relate.workers.id.through(relate.spaceWorkers.workerId),
      to: relate.spaces.id.through(relate.spaceWorkers.spaceId),
    }),
    runs: relate.many.runs(),
  },
  tasks: {
    space: relate.one.spaces({ from: relate.tasks.spaceId, to: relate.spaces.id }),
    runner: relate.one.spaceRunners({ from: relate.tasks.runnerId, to: relate.spaceRunners.id }),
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
  runEvents: {
    run: relate.one.runs({ from: relate.runEvents.runId, to: relate.runs.id }),
  },
}));
