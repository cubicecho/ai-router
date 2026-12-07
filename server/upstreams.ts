// The three deployments this UI sits over. The list is fixed: each one has its own committed schema
// (`schemas/<id>.graphql`), its own operations (`web/graphql/<id>/`) and its own pages, so adding one is code, not
// configuration. Only where each runs, and the credential it takes, come from the environment.

/** The upstreams, by the id the UI and the server name them with. */
export const UPSTREAM_IDS = ['agent-router', 'llm-router', 'mcp-router'] as const;

/** One upstream's id. */
export type UpstreamId = (typeof UPSTREAM_IDS)[number];

/** How the server sends an upstream's credential. */
export const CredentialHeader = {
  /** `Authorization: Bearer <value>`. */
  Bearer: 'bearer',
  /** `x-api-key: <value>`. */
  ApiKey: 'api-key',
} as const;

/** One of {@link CredentialHeader}'s values. */
export type CredentialHeader = (typeof CredentialHeader)[keyof typeof CredentialHeader];

/** What the code knows about an upstream, whatever deployment it points at. */
export interface UpstreamDefinition {
  /** The id, as in {@link UPSTREAM_IDS}. */
  id: UpstreamId;
  /** What the UI calls it. */
  title: string;
  /** The environment variable holding its base URL, such as `http://agent-router.lan:3100`. */
  urlEnv: string;
  /** The environment variable holding its credential. */
  credentialEnv: string;
  /** How the credential is sent. */
  credentialHeader: CredentialHeader;
  /** Whether it serves GraphQL subscriptions over SSE, which the server then streams through. */
  hasSubscriptions: boolean;
  /** What a missing credential means, for the boot log. */
  credentialNote: string;
}

/** The upstreams, by id. */
export const UPSTREAMS: Readonly<Record<UpstreamId, UpstreamDefinition>> = Object.freeze({
  'agent-router': {
    id: 'agent-router',
    title: 'agent-router',
    urlEnv: 'AGENT_ROUTER_URL',
    credentialEnv: 'AGENT_ROUTER_ADMIN_TOKEN',
    credentialHeader: CredentialHeader.Bearer,
    hasSubscriptions: true,
    credentialNote: 'agent-router answers without one only under its own SECURE_LOCAL_NET.',
  },
  'llm-router': {
    id: 'llm-router',
    title: 'llm-router',
    urlEnv: 'LLM_ROUTER_URL',
    credentialEnv: 'LLM_ROUTER_TOKEN',
    credentialHeader: CredentialHeader.Bearer,
    hasSubscriptions: false,
    credentialNote: 'llm-router 2.x has no auth, so none is needed yet.',
  },
  'mcp-router': {
    id: 'mcp-router',
    title: 'mcp-router',
    urlEnv: 'MCP_ROUTER_URL',
    credentialEnv: 'MCP_ROUTER_API_KEY',
    credentialHeader: CredentialHeader.ApiKey,
    hasSubscriptions: false,
    credentialNote: 'mcp-router refuses every field without an API key made with canManage.',
  },
});

/** Where every upstream serves GraphQL, under its base URL. */
export const UPSTREAM_GRAPHQL_PATH = '/graphql';

/**
 * A path under an upstream's base URL, keeping any path the base already has.
 *
 * @param baseUrl - Where it runs, such as `http://host/agents`.
 * @param path - A path starting `/`, such as {@link UPSTREAM_GRAPHQL_PATH}.
 * @returns The joined URL: `http://host/agents/graphql`.
 */
export function upstreamUrl(baseUrl: URL | string, path: string): URL {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  return url;
}

/**
 * Whether a string names an upstream.
 *
 * @param value - A path segment, say.
 * @returns True for one of {@link UPSTREAM_IDS}.
 */
export function isUpstreamId(value: string): value is UpstreamId {
  return UPSTREAM_IDS.some((id) => id === value);
}

/**
 * Builds a value for every upstream.
 *
 * @typeParam T - What each upstream gets.
 * @param buildFor - Builds one upstream's value.
 * @returns The values, by id.
 */
export function byUpstream<T>(buildFor: (id: UpstreamId) => T): Readonly<Record<UpstreamId, T>> {
  return Object.freeze({
    'agent-router': buildFor('agent-router'),
    'llm-router': buildFor('llm-router'),
    'mcp-router': buildFor('mcp-router'),
  });
}

/**
 * Builds a value for every upstream from work that waits, all of it at once.
 *
 * @typeParam T - What each upstream gets.
 * @param buildFor - Builds one upstream's value.
 * @returns The values, by id. Rejects with the first failure.
 */
export async function byUpstreamAsync<T>(
  buildFor: (id: UpstreamId) => Promise<T>,
): Promise<Readonly<Record<UpstreamId, T>>> {
  const values = await Promise.all(UPSTREAM_IDS.map(buildFor));
  return byUpstream((id) => values[UPSTREAM_IDS.indexOf(id)]);
}

/** The headers each way of sending a credential puts it in. */
const HEADERS_BY_CREDENTIAL_HEADER = {
  [CredentialHeader.Bearer]: (credential) => ({ authorization: `Bearer ${credential}` }),
  [CredentialHeader.ApiKey]: (credential) => ({ 'x-api-key': credential }),
} satisfies Record<CredentialHeader, (credential: string) => Record<string, string>>;

/**
 * The headers that carry an upstream's credential.
 *
 * @param definition - The upstream.
 * @param credential - Its credential, or null for none.
 * @returns The header to send, or none.
 */
export function credentialHeaders(definition: UpstreamDefinition, credential: string | null): Record<string, string> {
  if (credential === null) {
    return {};
  }
  return HEADERS_BY_CREDENTIAL_HEADER[definition.credentialHeader](credential);
}
