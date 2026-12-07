// Boot: read the configuration and the UI's operations, then listen. Stops on SIGTERM or SIGINT.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import { createApp } from './app.ts';
import { CALLBACK_PATH } from './auth.ts';
import { ConfigError, readConfig } from './config.ts';
import { OperationFileError, readOperationCatalogue } from './operations.ts';
import { UPSTREAM_IDS, UPSTREAMS } from './upstreams.ts';

const root = new URL('../', import.meta.url);

/**
 * Runs one step of boot, and stops with its message when the setup it reads can't be used.
 *
 * @typeParam T - What the step gives.
 * @param label - What the message is printed under, such as `config`.
 * @param step - The step.
 * @returns What the step gave.
 */
async function bootStep<T>(label: string, step: () => T | Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    const isSetupError = error instanceof ConfigError || error instanceof OperationFileError;
    if (isSetupError) {
      console.error(`[${label}] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}

const config = await bootStep('config', () => readConfig());
const operations = await bootStep('operations', () =>
  readOperationCatalogue(fileURLToPath(new URL('web/graphql/', root))),
);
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
