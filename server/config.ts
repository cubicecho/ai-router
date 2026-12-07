// Everything the server reads from the environment, read once at boot. Nothing else reads `process.env`.
import { AUTH_CONFIG_DEFAULTS, HTTP_DEFAULTS } from './defaults.ts';
import { UPSTREAM_IDS, UPSTREAMS, type UpstreamId } from './upstreams.ts';
import { UrlProtocol } from './vocabulary.ts';

/** The values, in any case, that turn a flag on. */
const FLAG_ON_VALUES: readonly string[] = ['1', 'true', 'yes'];
/** What `TRUST_PROXY` is set to to trust no proxy. */
const TRUST_PROXY_OFF = 'false';

/** One upstream as this deployment reaches it. */
export interface UpstreamTarget {
  /** Its base URL, without `/graphql`. Null when unset: its pages say so, and its operations answer 503. */
  baseUrl: URL | null;
  /** Its credential, or null for none. */
  credential: string | null;
}

/** Sign-in through an OpenID Connect provider. */
export interface OidcConfig {
  /** The issuer, whose `/.well-known/openid-configuration` is read at boot. */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** What the sign-in button calls the provider. */
  name: string;
}

/** The server's configuration. */
export interface Config {
  port: number;
  /** Production serves the built UI from `dist/`; development leaves that to Vite. */
  isProduction: boolean;
  /** Where people open the UI, and where sign-in comes back to. */
  appUrl: URL;
  /** Signs session cookies. */
  sessionSecret: string;
  /** Whoever opens the UI is signed in, with no provider: for a private network only. */
  secureLocalNet: boolean;
  /** Sign-in, or null when only {@link Config.secureLocalNet} lets people in. */
  oidc: OidcConfig | null;
  /** Express's `trust proxy`, for `X-Forwarded-*`. */
  trustProxy: boolean | number | string;
  /** Each upstream, by id. */
  upstreams: Readonly<Record<UpstreamId, UpstreamTarget>>;
}

/** A setting that can't be used; boot prints it and stops. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Reads a boolean flag.
 *
 * @param value - The variable's value.
 * @returns True for `1`, `true` or `yes`, in any case.
 */
function isOn(value: string | undefined): boolean {
  return FLAG_ON_VALUES.includes((value ?? '').trim().toLowerCase());
}

/**
 * Reads a variable, treating an empty one as unset.
 *
 * @param env - The environment.
 * @param name - The variable.
 * @returns Its trimmed value, or null.
 */
function read(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? null : value;
}

/**
 * Reads a URL variable.
 *
 * @param env - The environment.
 * @param name - The variable.
 * @returns The URL, or null when unset.
 * @throws {@link ConfigError} When it is set but not an http(s) URL.
 */
function readUrl(env: NodeJS.ProcessEnv, name: string): URL | null {
  const value = read(env, name);
  if (value === null) {
    return null;
  }
  const url = URL.parse(value);
  if (url === null || (url.protocol !== UrlProtocol.Http && url.protocol !== UrlProtocol.Https)) {
    throw new ConfigError(`${name} must be an http or https URL, not "${value}".`);
  }
  return url;
}

/**
 * Reads `TRUST_PROXY` as Express takes it.
 *
 * @param value - The variable's value.
 * @returns False when unset, a hop count for a number, else the value as given.
 */
function readTrustProxy(value: string | null): boolean | number | string {
  if (value === null || value === TRUST_PROXY_OFF) {
    return false;
  }
  return /^\d+$/.test(value) ? Number(value) : value;
}

/**
 * Reads the OIDC settings, all or none.
 *
 * @param env - The environment.
 * @returns The provider, or null when none is set.
 * @throws {@link ConfigError} When only some are set.
 */
function readOidc(env: NodeJS.ProcessEnv): OidcConfig | null {
  const issuer = read(env, 'OIDC_ISSUER');
  const clientId = read(env, 'OIDC_CLIENT_ID');
  const clientSecret = read(env, 'OIDC_CLIENT_SECRET');
  if (issuer === null && clientId === null && clientSecret === null) {
    return null;
  }
  if (issuer === null || clientId === null || clientSecret === null) {
    throw new ConfigError('OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET are set together or not at all.');
  }
  return { issuer, clientId, clientSecret, name: read(env, 'OIDC_NAME') ?? AUTH_CONFIG_DEFAULTS.providerName };
}

/**
 * Reads the configuration.
 *
 * @param env - The environment; the process's by default.
 * @returns The configuration.
 * @throws {@link ConfigError} For a value that can't be used, or a deployment nobody can sign in to.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(read(env, 'PORT') ?? HTTP_DEFAULTS.port);
  if (!Number.isInteger(port) || port <= 0) {
    throw new ConfigError(`PORT must be a port number, not "${env.PORT}".`);
  }
  const isProduction = env.NODE_ENV === 'production';
  const secureLocalNet = isOn(env.SECURE_LOCAL_NET);
  const oidc = readOidc(env);
  if (oidc === null && !secureLocalNet) {
    throw new ConfigError(
      'Nobody could sign in: set OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET, or SECURE_LOCAL_NET=1.',
    );
  }
  const sessionSecret = read(env, 'SESSION_SECRET') ?? '';
  const { minSecretLength } = AUTH_CONFIG_DEFAULTS;
  if (oidc !== null && sessionSecret.length < minSecretLength) {
    throw new ConfigError(`SESSION_SECRET must be at least ${minSecretLength} characters: openssl rand -hex 32.`);
  }
  const upstreams = Object.fromEntries(
    UPSTREAM_IDS.map((id) => {
      const definition = UPSTREAMS[id];
      return [id, { baseUrl: readUrl(env, definition.urlEnv), credential: read(env, definition.credentialEnv) }];
    }),
  ) as Record<UpstreamId, UpstreamTarget>;
  return {
    port,
    isProduction,
    appUrl: readUrl(env, 'APP_URL') ?? new URL(`http://localhost:${port}`),
    sessionSecret,
    secureLocalNet,
    oidc,
    trustProxy: readTrustProxy(read(env, 'TRUST_PROXY')),
    upstreams: Object.freeze(upstreams),
  };
}
