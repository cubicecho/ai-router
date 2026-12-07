import type { WorkerFieldsFragment } from '../__generated__/agent-router';
import { NAME_HINT, NAME_PATTERN } from '../agents/names';

/** The built-in worker's name: agent-router's own process, which has no key and is never deleted. */
export const LOCAL_WORKER_NAME = 'local';

/**
 * Whether a worker is the built-in one, inside agent-router.
 *
 * @param worker - The worker.
 * @returns true for `local`.
 */
export function isLocalWorker(worker: Pick<WorkerFieldsFragment, 'name'>): boolean {
  return worker.name === LOCAL_WORKER_NAME;
}

/**
 * Checks a new worker's name as the server will: a router name, and never the built-in worker's.
 *
 * @param value - The name as typed.
 * @returns What is wrong with it, or undefined.
 */
export function workerNameError(value: string): string | undefined {
  const name = value.trim();
  if (NAME_PATTERN.test(name) === false) {
    return NAME_HINT;
  }
  return name === LOCAL_WORKER_NAME ? `"${LOCAL_WORKER_NAME}" is kept for the worker inside agent-router.` : undefined;
}

/**
 * Puts the built-in worker first, and the rest in the order given.
 *
 * @typeParam T - The worker rows.
 * @param workers - The workers, as the query sorted them.
 * @returns A new list, `local` first.
 */
export function localFirst<T extends Pick<WorkerFieldsFragment, 'name'>>(workers: readonly T[]): T[] {
  return [...workers.filter(isLocalWorker), ...workers.filter((worker) => isLocalWorker(worker) === false)];
}

/**
 * Names a worker with the machine it said it runs on, when it has said.
 *
 * @param worker - The worker.
 * @returns Such as "build-box (ci-03)", or the name alone.
 */
export function workerLabelOf(worker: Pick<WorkerFieldsFragment, 'name' | 'host'>): string {
  return worker.host === null ? worker.name : `${worker.name} (${worker.host})`;
}

/** What a workspace pinned to no worker runs on. */
export const ANY_WORKER = 'Any worker that offers the model';

/**
 * Names the workers a workspace is pinned to, in the order it prefers them.
 *
 * @param workers - Them, in order; none for a workspace pinned to none.
 * @returns Such as "build-box, local", or {@link ANY_WORKER}.
 */
export function workerNamesOf(workers: readonly Pick<WorkerFieldsFragment, 'name'>[]): string {
  return workers.length === 0 ? ANY_WORKER : workers.map((worker) => worker.name).join(', ');
}

/**
 * Whether a run's tools would depend on which of some workers it lands on.
 *
 * @param workers - The workers.
 * @returns true when two that are online offer different servers. One that is offline hasn't said.
 */
export function offerDifferentServers(
  workers: readonly Pick<WorkerFieldsFragment, 'name' | 'online' | 'localServers'>[],
): boolean {
  const offers = workers
    .filter((worker) => worker.online && isLocalWorker(worker) === false)
    .map((worker) => [...worker.localServers].sort().join('\n'));
  return new Set(offers).size > 1;
}

/**
 * Says which models a worker may run: its own loop's, the providers it is given, or every one agent-router has.
 *
 * @param worker - The worker.
 * @returns One line.
 */
export function workerModelsOf(worker: Pick<WorkerFieldsFragment, 'models' | 'providers'>): string {
  const ownModels = worker.models.filter((model): model is string => typeof model === 'string');
  if (ownModels.length > 0) {
    return `Its own loop: ${ownModels.join(', ')}`;
  }
  if (worker.providers.length > 0) {
    return `Providers: ${worker.providers.map((provider) => provider.name).join(', ')}`;
  }
  return 'Every provider';
}

/** What a worker's status badge says, and the colour that repeats it. */
export const WorkerStatus = {
  /** agent-router itself: always there. */
  BuiltIn: 'built-in',
  /** Turned off: it takes no new run, wherever it is. */
  Off: 'off',
  /** Its channel is open: it takes runs now. */
  Online: 'online',
  /** It has dialled in before, but its channel is closed: it takes no run until it is back. */
  Offline: 'offline',
  /** It has never dialled in. */
  NeverSeen: 'never-seen',
} as const;

/** One of the statuses a worker's badge shows. */
export type WorkerStatus = (typeof WorkerStatus)[keyof typeof WorkerStatus];

/**
 * Reads where a worker stands: turned off, or connected now, or not, and whether it ever has been.
 *
 * @param worker - The worker.
 * @returns Its status.
 */
export function workerStatusOf(
  worker: Pick<WorkerFieldsFragment, 'name' | 'lastSeenAt' | 'online' | 'enabled'>,
): WorkerStatus {
  if (worker.enabled === false) {
    return WorkerStatus.Off;
  }
  if (isLocalWorker(worker)) {
    return WorkerStatus.BuiltIn;
  }
  if (worker.online) {
    return WorkerStatus.Online;
  }
  return worker.lastSeenAt === null ? WorkerStatus.NeverSeen : WorkerStatus.Offline;
}

/** What the how-to writes where agent-router's address belongs: the UI never learns it. */
export const ROUTER_URL_PLACEHOLDER = 'http://agent-router.lan:3100';

/**
 * The command that starts a worker on another machine, for the how-to beside the list.
 *
 * @param routerUrl - agent-router's address, as the worker reaches it.
 * @param key - The worker's key, or a placeholder for it.
 * @returns One shell line.
 */
export function workerCommandOf(routerUrl: string, key: string): string {
  return `AGENT_ROUTER_URL=${routerUrl} AGENT_ROUTER_WORKER_KEY=${key} WORKER_CONFIG=./worker.json agent-router-worker`;
}

/** What the how-to writes where a key belongs, before there is one to show. */
export const WORKER_KEY_PLACEHOLDER = 'aiw_…';
