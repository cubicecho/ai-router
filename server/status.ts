// Whether each upstream is set up and answering, for the UI's overview and its pages' notices.
import type { UpstreamTarget } from './config.ts';
import { UPSTREAM_IDS, UPSTREAMS, type UpstreamId, upstreamUrl } from './upstreams.ts';

/** How long a health check may take, in ms. */
const HEALTH_TIMEOUT_MS = 3_000;
/** Where every upstream answers its health. */
const HEALTH_PATH = '/healthz';

/** One upstream's state, as the UI shows it. Never its address or its credential. */
export interface UpstreamStatus {
  id: UpstreamId;
  title: string;
  /** Whether this deployment names its URL. */
  configured: boolean;
  /** Whether this deployment holds a credential for it. */
  credentialSet: boolean;
  /** Whether its `/healthz` answered OK just now. False when not configured. */
  reachable: boolean;
  /** The version its health reported, when it did. */
  version: string | null;
  /** The variable that sets its URL, for the notice when it is unset. */
  urlEnv: string;
}

/**
 * Checks one upstream's health.
 *
 * @param baseUrl - Where it runs.
 * @param send - How the request leaves.
 * @returns Whether it answered OK, and its version if it said one.
 */
async function checkOne(baseUrl: URL, send: typeof fetch): Promise<{ reachable: boolean; version: string | null }> {
  try {
    const response = await send(upstreamUrl(baseUrl, HEALTH_PATH), { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    const body = (await response.json().catch(() => ({}))) as { version?: unknown };
    return { reachable: response.ok, version: typeof body.version === 'string' ? body.version : null };
  } catch {
    return { reachable: false, version: null };
  }
}

/**
 * Reads every upstream's state, at once.
 *
 * @param targets - Each upstream as this deployment reaches it.
 * @param send - How the requests leave.
 * @returns One state per upstream, in {@link UPSTREAM_IDS}' order.
 */
export async function readUpstreamStatus(
  targets: Readonly<Record<UpstreamId, UpstreamTarget>>,
  send: typeof fetch,
): Promise<UpstreamStatus[]> {
  return Promise.all(
    UPSTREAM_IDS.map(async (id) => {
      const definition = UPSTREAMS[id];
      const target = targets[id];
      const health =
        target.baseUrl === null ? { reachable: false, version: null } : await checkOne(target.baseUrl, send);
      return {
        id,
        title: definition.title,
        configured: target.baseUrl !== null,
        credentialSet: target.credential !== null,
        urlEnv: definition.urlEnv,
        ...health,
      };
    }),
  );
}
