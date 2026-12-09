import path from 'node:path';
import { DatabaseBootError } from '@cubicecho/server-kit/db';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import { createApp } from './app.ts';
import { ConfigError, ROOT, readConfig } from './config.ts';
import { openDatabase } from './db/client.ts';
import { LISTEN_DEFAULTS } from './defaults.ts';
import { firstStart } from './first-start.ts';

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

const { box, madeDefaultSpace } = await firstStart(database.db, config.secretKey);
if (madeDefaultSpace) {
  console.log('[spaces] made the default space');
}
if (config.secretKey === null) {
  console.log('[secrets] sealing with the key kept in the database; set AI_ROUTER_SECRET_KEY to keep it elsewhere');
}

const app = createApp({
  db: database.db,
  box,
  isProduction: config.isProduction,
  ...(config.isProduction ? { staticDir: path.join(ROOT, 'dist') } : {}),
});
const server = app.listen(config.port, LISTEN_DEFAULTS.host, () => {
  console.log(`[server] ready on port ${config.port}, over ${database.location}. No auth: trusted networks only.`);
});
stopOnSignals(server, {
  after: async () => {
    await app.closeDoors();
    await database.close();
  },
});
