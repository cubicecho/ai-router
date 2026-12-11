import type { FeatureSwitches } from '../app/features.ts';
import type { DB } from '../db/client.ts';
import type { PoolBalancer } from '../pools/balancer.ts';
import type { ModelLists } from '../providers/model-lists.ts';
import type { SecretBox } from '../secrets/secret-box.ts';
import type { TaskRuntime } from '../tasks/runtime.ts';
import type { ActivityLog } from '../tools/activity-log.ts';
import type { ServerRuntimes } from '../tools/server-runtime.ts';
import type { ServerSignals } from '../tools/server-signals.ts';
import type { ServerTrials } from '../tools/server-trials.ts';

/** What every resolver reads. There is no caller: the MVP has no auth. */
export interface GraphQLContext {
  db: DB;
  /** Seals what a mutation stores as a secret. */
  box: SecretBox;
  /** Tasks, runs and workers: what `Run.terminalOpen` and `Worker.online` read. */
  tasks: TaskRuntime;
  /** Which parts of the app are on: what `app.features` reads and `setFeatures` writes through. */
  features: FeatureSwitches;
  /** Each provider's model list, shared with `/v1/models`: what `providerModels` reads and a provider's write drops. */
  modelLists: ModelLists;
  /** The pools' balancer, shared with `/v1`: what `poolLoad` reads. */
  pools: PoolBalancer;
  /** The servers' runtimes in the tools door's pool: what `Server.runtime` reads and `restartServer` restarts. */
  serverRuntimes: ServerRuntimes;
  /** Lists and tries the servers on the tools door's pool: what `serverCapabilities` and the try mutations use. */
  serverTrials: ServerTrials;
  /** Each server's newest calls on the tools door: what `Server.activity` reads and `clearServerActivity` clears. */
  serverActivity: ActivityLog;
  /** The tools door's servers' signals: a write to a server or a workspace's links tells the door's clients. */
  serverSignals: Pick<ServerSignals, 'rowsChanged'>;
}
