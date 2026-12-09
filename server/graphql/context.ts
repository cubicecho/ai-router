import type { DB } from '../db/client.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';

/** What every resolver reads. There is no caller: the MVP has no auth. */
export interface GraphQLContext {
  db: DB;
  /** Seals what a mutation stores as a secret. */
  box: SecretBox;
  /** Tasks, runs and workers: the live bus, the open channels, and what the task mutations act on. */
  tasks: TaskRuntime;
  /** The HTTP request, as Yoga adds it. Its signal ends a subscription whose client left. */
  request?: { signal?: AbortSignal };
}
