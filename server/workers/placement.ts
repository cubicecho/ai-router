/** Why no worker can take a run. */
export const PlacementRefusal = {
  /** None of its workers is online. */
  Offline: 'offline',
  /** Every one that is online runs as many runs as it may. */
  Busy: 'busy',
} as const;
export type PlacementRefusal = (typeof PlacementRefusal)[keyof typeof PlacementRefusal];

/** What placing a run reads about the workers. A null worker is `local`. */
export interface PlacementWorkers {
  /**
   * Whether a remote worker takes runs now.
   *
   * @param workerId - The worker.
   * @returns True while its channel is open.
   */
  isOnline(workerId: string): boolean;
  /**
   * Whether a worker may take one more run.
   *
   * @param workerId - The worker.
   * @returns True while it has room.
   */
  hasRoom(workerId: string | null): boolean;
  /**
   * Counts the runs on a worker.
   *
   * @param workerId - The worker.
   * @returns How many.
   */
  inUse(workerId: string): number;
  /**
   * Says when a worker was last given a run.
   *
   * @param workerId - The worker.
   * @returns A number that grows with each run given to any worker, or 0 for a worker given none.
   */
  lastTakenAt(workerId: string): number;
}

/** Where a run goes, or why it can't. A null worker is `local`. */
export type Placement = { ok: true; workerId: string | null } | { ok: false; why: PlacementRefusal };

/**
 * Chooses the worker a run goes to.
 *
 * @param candidates - The workers it may go to, null for `local`.
 * @param workers - What is known of them now.
 * @param [preferred] - The remote worker it goes to if that one can take it, such as its conversation's last.
 * @returns The worker, or why there is none.
 *
 * @remarks
 * The least busy remote worker with room takes it, and the one given a run longest ago where several are. `local` is
 * for overflow: it takes a run only when no remote worker can, since it has none of their machines' servers.
 */
export function placeRun(
  candidates: readonly (string | null)[],
  workers: PlacementWorkers,
  preferred: string | null = null,
): Placement {
  const remotes = candidates.filter((workerId) => workerId !== null);
  const online = remotes.filter((workerId) => workers.isOnline(workerId));
  const free = online.filter((workerId) => workers.hasRoom(workerId));
  if (preferred !== null && free.includes(preferred)) {
    return { ok: true, workerId: preferred };
  }
  const [leastBusy] = free.toSorted(
    (a, b) => workers.inUse(a) - workers.inUse(b) || workers.lastTakenAt(a) - workers.lastTakenAt(b),
  );
  if (leastBusy !== undefined) {
    return { ok: true, workerId: leastBusy };
  }
  const hasLocal = candidates.includes(null);
  if (hasLocal && workers.hasRoom(null)) {
    return { ok: true, workerId: null };
  }
  const isBusy = hasLocal || online.length > 0;
  return { ok: false, why: isBusy ? PlacementRefusal.Busy : PlacementRefusal.Offline };
}
