import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';
import { MAX_PORT } from './consts.ts';
import { LISTEN_DEFAULTS, SEALING_DEFAULTS } from './defaults.ts';

// The environment, read once at boot. Only `index.ts` calls `readConfig`; everything else is handed what it needs.

/** What `version()` answers when package.json cannot be read. */
const UNKNOWN_VERSION = 'unknown';

/** The repository's root, where package.json, drizzle/ and dist/ sit. */
export const ROOT = path.resolve(import.meta.dirname, '..');

const envSchema = z.object({
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL is required: a postgres:// URL. `npm run db:up` starts one on 127.0.0.1:5442.' })
    .refine((value) => /^postgres(ql)?:\/\//.test(value), 'DATABASE_URL must be a postgres:// URL.'),
  PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(LISTEN_DEFAULTS.port),
  AI_ROUTER_SECRET_KEY: z
    .string()
    .min(
      SEALING_DEFAULTS.minSecretLength,
      `AI_ROUTER_SECRET_KEY must be at least ${SEALING_DEFAULTS.minSecretLength} characters, such as one from \`openssl rand -hex 32\`.`,
    )
    .optional(),
  AI_ROUTER_PUBLIC_URL: z
    .url({
      protocol: /^https?$/,
      error:
        'AI_ROUTER_PUBLIC_URL must be the app\'s http(s) address as workers reach it, such as "http://ai-router.lan:3000".',
    })
    .optional(),
  NODE_ENV: z.string().optional(),
});

/** What the server runs with. */
export interface Config {
  databaseUrl: string;
  port: number;
  /** What sealed secrets are sealed with. Null: the key the first start made and keeps in the `settings` row. */
  secretKey: string | null;
  /** Whether GraphiQL is off and the built web app is served. */
  isProduction: boolean;
  /**
   * The app as workers reach it, with no trailing slash: each run's `modelsUrl` and `mcpUrl` are under it.
   * `AI_ROUTER_PUBLIC_URL`, or `http://localhost:<port>`.
   */
  publicUrl: string;
}

/** The environment is wrong: the message says which variable, and how to fix it. */
export class ConfigError extends Error {
  /**
   * @param message - What is wrong.
   */
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/**
 * Reads the config from the environment.
 *
 * @param env - The environment.
 * @returns The config.
 * @throws {@link ConfigError} naming every variable that is wrong.
 */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  // An empty variable is an unset one, as a compose file's `FOO=` leaves it.
  const given = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value !== ''));
  const parsed = envSchema.safeParse(given);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map(({ message }) => message).join('\n'));
  }
  const values = parsed.data;
  return {
    databaseUrl: values.DATABASE_URL,
    port: values.PORT,
    secretKey: values.AI_ROUTER_SECRET_KEY ?? null,
    isProduction: values.NODE_ENV === 'production',
    publicUrl: (values.AI_ROUTER_PUBLIC_URL ?? `http://localhost:${values.PORT}`).replace(/\/+$/, ''),
  };
}

/**
 * The release that is running, from package.json.
 *
 * @returns The version, or a placeholder when the manifest cannot be read.
 */
export function version(): string {
  try {
    const manifest: unknown = createRequire(import.meta.url)(path.join(ROOT, 'package.json'));
    const isNamed = typeof manifest === 'object' && manifest !== null && 'version' in manifest;
    return isNamed && typeof manifest.version === 'string' ? manifest.version : UNKNOWN_VERSION;
  } catch {
    return UNKNOWN_VERSION;
  }
}
