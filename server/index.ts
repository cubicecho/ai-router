// Boot: read the configuration and the UI's operations, then listen. Stops on SIGTERM or SIGINT.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import { createApp } from './app.ts';
import { CALLBACK_PATH } from './auth.ts';
import { ConfigError, readConfig } from './config.ts';
import { readOperationCatalogue } from './operations.ts';
import { UPSTREAM_IDS, UPSTREAMS } from './upstreams.ts';

const root = new URL('../', import.meta.url);

let config: ReturnType<typeof readConfig>;
try {
  config = readConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`[config] ${error.message}`);
    process.exit(1);
  }
  throw error;
}

const operations = await readOperationCatalogue(fileURLToPath(new URL('web/graphql/', root)));
const { version } = JSON.parse(await readFile(new URL('package.json', root), 'utf8')) as { version: string };
const { app, proxy } = createApp({
  config,
  operations,
  version,
  distDir: config.isProduction ? fileURLToPath(new URL('dist/', root)) : undefined,
});

for (const id of UPSTREAM_IDS) {
  const definition = UPSTREAMS[id];
  const target = config.upstreams[id];
  if (target.baseUrl === null) {
    console.warn(`[upstreams] ${id}: ${definition.urlEnv} is unset, so its pages say so.`);
    continue;
  }
  const credential = target.credential === null ? `no credential (${definition.credentialNote})` : 'with a credential';
  console.log(`[upstreams] ${id}: ${target.baseUrl.origin}, ${credential}, ${operations[id].size} operations`);
}
if (config.secureLocalNet) {
  console.warn(
    '[auth] SECURE_LOCAL_NET is on: whoever opens the UI is signed in, and acts with every upstream credential.',
  );
}
if (config.oidc !== null) {
  console.log(`[auth] sign-in through ${config.oidc.issuer}; register ${new URL(CALLBACK_PATH, config.appUrl).href}`);
}

const server = app.listen(config.port, () => {
  console.log(`[http] ai-router ${version} on :${config.port}, for ${config.appUrl.origin}`);
});
stopOnSignals(server, { cutOff: () => proxy.closeStreams() });
