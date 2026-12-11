import path from 'node:path';
import { DatabaseBootError } from '@cubicecho/server-kit/db';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import { createFeatureSwitches, loadFeatures } from './app/features.ts';
import { createApp } from './app.ts';
import { ConfigError, ROOT, readConfig } from './config.ts';
import { openDatabase } from './db/client.ts';
import { LISTEN_DEFAULTS } from './defaults.ts';
import { firstStart } from './first-start.ts';
import { recoverOpenRuns } from './runs/report.ts';
import { startRunUpkeep } from './runs/upkeep.ts';
import { createTaskRuntime } from './tasks/runtime.ts';

// Boot only: read the environment, ready Postgres, build the app, listen, and stop cleanly on a signal.

let config: ReturnType<typeof readConfig>;
try {
  config = readConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`[config] ${error.message}`);
    process.exit(1);
  }
  throw error;
}

const database = openDatabase(config.databaseUrl, config.isProduction);
try {
  // Before migrating, so a server that is too old is refused with nothing changed.
  await database.prepare();
} catch (error) {
  if (error instanceof DatabaseBootError) {
    console.error(`[db] ${error.message}`);
    process.exit(1);
  }
  throw error;
}
// At boot, so `docker compose up` on a fresh volume is the whole install.
await database.migrate();

const { box, madeDefaultWorkspace, madeAgentsServer } = await firstStart(database.db, config.secretKey);
if (madeDefaultWorkspace) {
  console.log('[workspaces] made the default workspace');
}
if (madeAgentsServer) {
  console.log('[servers] made the built-in agents server');
}
if (config.secretKey === null) {
  console.log('[secrets] sealing with the key kept in the database; set AI_ROUTER_SECRET_KEY to keep it elsewhere');
}

const features = createFeatureSwitches(await loadFeatures(database.db));

const tasks = createTaskRuntime({ db: database.db });
// Runs the last process left open: each one's worker gets its grace to dial in again and say it still holds them.
const recovered = await recoverOpenRuns(tasks);
if (recovered > 0) {
  console.log(`[runs] ${recovered} runs were open at the last stop; their workers have their grace to come back`);
}

// Stops runs past the running time limit and prunes old runs' events, on unref'd timers.
const upkeep = startRunUpkeep(tasks);

const app = createApp({
  db: database.db,
  box,
  tasks,
  features,
  isProduction: config.isProduction,
  ...(config.isProduction ? { staticDir: path.join(ROOT, 'dist') } : {}),
});
const server = app.listen(config.port, LISTEN_DEFAULTS.host, () => {
  console.log(`[server] ready on port ${config.port}, over ${database.location}. No auth: trusted networks only.`);
  // After listening, so a slow server's start never holds the app up.
  app
    .warmServers()
    .then((count) => {
      if (count > 0) {
        console.log(`[servers] warmed ${count} kept warm`);
      }
    })
    .catch((error: unknown) => console.error('[servers] warming failed:', error));
});
// Worker channels and the doors' event streams are SSE streams that never end on their own: `cutOff` ends them cleanly.
stopOnSignals(server, {
  cutOff: () => {
    upkeep.stop();
    tasks.stop();
  },
  after: async () => {
    await app.closeDoors();
    await database.close();
  },
});
