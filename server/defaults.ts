// The server's tunable values, one group per concept they tune. Imports nothing.

/** The HTTP server itself. */
export interface HttpSettings {
  /** Where the server listens; `PORT` overrides it. */
  port: number;
  /** The largest body the door takes: variables only, so small. */
  bodyLimit: string;
}

/** The HTTP server's defaults. */
export const HTTP_DEFAULTS: Readonly<HttpSettings> = Object.freeze({
  port: 3000,
  bodyLimit: '1mb',
});

/** What sign-in's environment falls back to, and what its secret is checked against. */
export interface AuthConfigSettings {
  /** What the sign-in button calls the provider; `OIDC_NAME` overrides it. */
  providerName: string;
  /** The shortest `SESSION_SECRET` accepted, in characters: `openssl rand -hex 32` gives 64. */
  minSecretLength: number;
}

/** Sign-in's environment defaults. */
export const AUTH_CONFIG_DEFAULTS: Readonly<AuthConfigSettings> = Object.freeze({
  providerName: 'SSO',
  minSecretLength: 32,
});

/** Sign-in's lifetimes and limits. */
export interface AuthSettings {
  /** How long a session lasts. */
  sessionDays: number;
  /** How long a sign-in may take at the provider. */
  signInMinutes: number;
  /** How long one request to the provider (discovery, token, keys) may take. */
  providerTimeoutMs: number;
  /** How many random bytes a state, nonce or PKCE verifier holds. */
  tokenBytes: number;
}

/** Sign-in's defaults. */
export const AUTH_DEFAULTS: Readonly<AuthSettings> = Object.freeze({
  sessionDays: 7,
  signInMinutes: 10,
  providerTimeoutMs: 10_000,
  tokenBytes: 32,
});

/** The door's limits. */
export interface ProxySettings {
  /** How long a query or mutation may take upstream before it is abandoned. */
  requestTimeoutSeconds: number;
}

/** The door's defaults. */
export const PROXY_DEFAULTS: Readonly<ProxySettings> = Object.freeze({
  requestTimeoutSeconds: 60,
});

/** The check of whether each upstream is answering. */
export interface StatusSettings {
  /** How long one upstream's health check may take. */
  healthTimeoutMs: number;
}

/** The health check's defaults. */
export const STATUS_DEFAULTS: Readonly<StatusSettings> = Object.freeze({
  healthTimeoutMs: 3_000,
});
