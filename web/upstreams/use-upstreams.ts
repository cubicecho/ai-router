import { useQuery } from '@tanstack/react-query';
import { RequestError, UNAUTHENTICATED } from '@/lib/gql';
import { isRecord } from '@/lib/is-record';
import { UPSTREAM_IDS, type UpstreamId } from '@/lib/upstreams';

/** One upstream's state, as `GET /api/upstreams` answers it. Never its address or its credential. */
export interface UpstreamStatus {
  id: UpstreamId;
  title: string;
  /** Whether this deployment names its URL. */
  configured: boolean;
  /** Whether this deployment holds a credential for it. */
  credentialSet: boolean;
  /** Whether its health answered just now. */
  reachable: boolean;
  version: string | null;
  /** The variable that sets its URL. */
  urlEnv: string;
}

/** The status the server refuses a missing session with. */
const UNAUTHORIZED = 401;

/** How often the states are read again while a page shows them, in ms. */
const REFRESH_MS = 30_000;

/**
 * Whether a value is one upstream's state as the server sends it.
 *
 * @param value - One entry of the answer.
 * @returns true when it names a known upstream and carries every field the pages read.
 */
function isUpstreamStatus(value: unknown): value is UpstreamStatus {
  if (!isRecord(value)) {
    return false;
  }
  const { id, title, configured, credentialSet, reachable, version, urlEnv } = value;
  const isKnown = UPSTREAM_IDS.some((upstream) => upstream === id);
  const hasFlags = [configured, credentialSet, reachable].every((flag) => typeof flag === 'boolean');
  const hasWords = typeof title === 'string' && typeof urlEnv === 'string';
  return isKnown && hasFlags && hasWords && (version === null || typeof version === 'string');
}

/**
 * Reads every upstream's state.
 *
 * @returns The states.
 * @throws {@link RequestError} UNAUTHENTICATED when signed out, or when the answer is not a list of states.
 */
async function readUpstreams(): Promise<UpstreamStatus[]> {
  const response = await fetch('/api/upstreams');
  if (response.status === UNAUTHORIZED) {
    throw new RequestError('Sign in first.', UNAUTHENTICATED);
  }
  if (!response.ok) {
    throw new RequestError(`The server answered HTTP ${response.status}.`, '');
  }
  const body: unknown = await response.json();
  const isStatusList = Array.isArray(body) && body.every(isUpstreamStatus);
  if (!isStatusList) {
    throw new RequestError("The server's answer is not a list of upstream states.", '');
  }
  return body;
}

/** Every upstream's state, refreshed while shown. */
export function useUpstreams() {
  return useQuery({ queryKey: ['upstreams'], queryFn: readUpstreams, refetchInterval: REFRESH_MS });
}
