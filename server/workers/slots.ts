/** One run's place on a worker, held until it is released. */
export interface RunSlot {
  /** Frees the place; calling it again does nothing. */
  release(): void;
}

/** The runs each worker holds a place for, from before they are recorded until their stretch ends. */
export interface RunSlots {
  /**
   * Holds a place on a worker. It never waits, so two requests at once can't both take the last one.
   *
   * @param workerId - The worker, or null for `local`.
   * @returns The place, to release once the run's stretch has ended or it turned out not to start.
   */
  take(workerId: string | null): RunSlot;
  /**
   * Counts the places held on a worker.
   *
   * @param workerId - The worker, or null for `local`.
   * @returns How many.
   */
  inUse(workerId: string | null): number;
  /**
   * Says when a place was last taken on a worker, as the order of every place taken.
   *
   * @param workerId - The worker, or null for `local`.
   * @returns A number that grows with each place taken on any worker, or 0 for a worker with none yet.
   */
  lastTakenAt(workerId: string | null): number;
}

/**
 * Builds the count of the runs on each worker, with none held.
 *
 * @returns The slots.
 */
export function createRunSlots(): RunSlots {
  const held = new Map<string | null, number>();
  const lastTaken = new Map<string | null, number>();
  let taken = 0;
  const inUse = (workerId: string | null): number => held.get(workerId) ?? 0;
  return {
    inUse,
    lastTakenAt: (workerId) => lastTaken.get(workerId) ?? 0,
    take(workerId) {
      taken += 1;
      lastTaken.set(workerId, taken);
      held.set(workerId, inUse(workerId) + 1);
      let isHeld = true;
      return {
        release() {
          if (isHeld) {
            isHeld = false;
            held.set(workerId, inUse(workerId) - 1);
          }
        },
      };
    },
  };
}
