import { describe, expect, it } from 'vitest';
import { PlacementRefusal, type PlacementWorkers, placeRun } from '../../server/workers/placement.ts';

/** One worker, as a test states it. */
interface Stated {
  online?: boolean;
  runs?: number;
  cap?: number;
  lastTakenAt?: number;
}

/**
 * Builds what placing reads from a few workers.
 *
 * @param stated - Each worker by id; `local` stands for the null one.
 * @returns The workers.
 */
function workersFrom(stated: Record<string, Stated>): PlacementWorkers {
  const at = (workerId: string | null): Stated => stated[workerId ?? 'local'] ?? {};
  return {
    isOnline: (workerId) => at(workerId).online ?? true,
    hasRoom: (workerId) => (at(workerId).runs ?? 0) < (at(workerId).cap ?? Number.POSITIVE_INFINITY),
    inUse: (workerId) => at(workerId).runs ?? 0,
    lastTakenAt: (workerId) => at(workerId).lastTakenAt ?? 0,
  };
}

const PLACED = (workerId: string | null) => ({ ok: true, workerId });

describe('placeRun', () => {
  it('picks the least busy worker', () => {
    expect(placeRun(['a', 'b'], workersFrom({ a: { runs: 2 }, b: { runs: 1 } }))).toEqual(PLACED('b'));
  });

  it('breaks a tie with the worker given a run longest ago', () => {
    expect(placeRun(['a', 'b'], workersFrom({ a: { lastTakenAt: 5 }, b: { lastTakenAt: 4 } }))).toEqual(PLACED('b'));
    expect(placeRun(['a', 'b'], workersFrom({ a: { lastTakenAt: 1 }, b: {} }))).toEqual(PLACED('b'));
  });

  it('passes over a worker that is offline or full', () => {
    const workers = workersFrom({ a: { online: false }, b: { runs: 1, cap: 1 }, c: { runs: 5 } });
    expect(placeRun(['a', 'b', 'c'], workers)).toEqual(PLACED('c'));
  });

  it('says they are offline only when none is online', () => {
    const offline = workersFrom({ a: { online: false }, b: { online: false } });
    expect(placeRun(['a', 'b'], offline)).toEqual({ ok: false, why: PlacementRefusal.Offline });
    const full = workersFrom({ a: { online: false }, b: { runs: 1, cap: 1 } });
    expect(placeRun(['a', 'b'], full)).toEqual({ ok: false, why: PlacementRefusal.Busy });
  });

  it('gives local a run only when it is alone, or no remote worker can take it', () => {
    expect(placeRun([null], workersFrom({}))).toEqual(PLACED(null));
    expect(placeRun(['a', null], workersFrom({ a: { runs: 7 } }))).toEqual(PLACED('a'));
    expect(placeRun([null, 'a'], workersFrom({ a: { runs: 1, cap: 1 } }))).toEqual(PLACED(null));
    expect(placeRun([null, 'a'], workersFrom({ a: { online: false } }))).toEqual(PLACED(null));
  });

  it('is busy when local is full too', () => {
    const workers = workersFrom({ local: { runs: 1, cap: 1 }, a: { online: false } });
    expect(placeRun([null, 'a'], workers)).toEqual({ ok: false, why: PlacementRefusal.Busy });
  });

  it('goes to the preferred worker when it can take it, and by load otherwise', () => {
    expect(placeRun(['a', 'b'], workersFrom({ a: { runs: 3 } }), 'a')).toEqual(PLACED('a'));
    expect(placeRun(['a', 'b'], workersFrom({ a: { online: false } }), 'a')).toEqual(PLACED('b'));
    expect(placeRun(['a', 'b'], workersFrom({ a: { runs: 1, cap: 1 } }), 'a')).toEqual(PLACED('b'));
    expect(placeRun(['b'], workersFrom({}), 'a')).toEqual(PLACED('b'));
  });

  it('leaves the candidates as they were', () => {
    const candidates = Object.freeze(['a', 'b']);
    placeRun(candidates, workersFrom({ a: { runs: 2 } }));
    expect(candidates).toEqual(['a', 'b']);
  });
});
