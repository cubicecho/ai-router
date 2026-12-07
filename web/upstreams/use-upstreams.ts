import { useQuery } from '@tanstack/react-query';
import { RequestError } from '@/lib/gql';
import type { UpstreamId } from '@/lib/upstreams';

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
 * Reads every upstream's state.
 *
 * @returns The states.
 * @throws {@link RequestError} UNAUTHENTICATED when signed out.
 */
async function readUpstreams(): Promise<UpstreamStatus[]> {
  const response = await fetch('/api/upstreams');
  if (response.status === UNAUTHORIZED) {
    throw new RequestError('Sign in first.', 'UNAUTHENTICATED');
  }
  if (response.ok === false) {
    throw new RequestError(`The server answered HTTP ${response.status}.`, '');
  }
  return response.json();
}

/** Every upstream's state, refreshed while shown. */
export function useUpstreams() {
  return useQuery({ queryKey: ['upstreams'], queryFn: readUpstreams, refetchInterval: REFRESH_MS });
}
