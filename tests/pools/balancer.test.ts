import type { Pool } from '../../server/db/tables/pools.ts';
import type { Provider } from '../../server/db/tables/providers.ts';
import { createPoolBalancer, outcomeOf, type PoolCandidate } from '../../server/pools/balancer.ts';
import { PoolAffinity, PoolStrategy, TargetOutcome } from '../../server/pools/vocabulary.ts';

/** When every row in these tests was made. */
const MADE_AT = new Date('2026-12-10T00:00:00Z');

/** How many keys the stickiness tests spread. */
const KEY_COUNT = 40;

/**
 * A provider row.
 *
 * @param name - Its name, which is its id too.
 * @returns The row.
 */
function provider(name: string): Provider {
  return {
    id: name,
    name,
    baseUrl: `http://${name}/v1`,
    apiKeySealed: null,
    hasApiKey: false,
    headersSealed: {},
    enabled: true,
    createdAt: MADE_AT,
    updatedAt: MADE_AT,
  };
}

/**
 * A pool row.
 *
 * @param overrides - What differs from a least-busy pool with no affinity.
 * @returns The row.
 */
function pool(overrides: Partial<Pool> = {}): Pool {
  return {
    id: 'pool-1',
    name: 'fast',
    enabled: true,
    strategy: PoolStrategy.LeastBusy,
    affinity: PoolAffinity.None,
    maxLoadFactor: null,
    createdAt: MADE_AT,
    updatedAt: MADE_AT,
    ...overrides,
  };
}

const TARGETS: PoolCandidate[] = [
  { provider: provider('a'), model: 'm' },
  { provider: provider('b'), model: 'm' },
  { provider: provider('c'), model: 'm' },
];

/**
 * The provider each lease went to.
 *
 * @param leases - The leases.
 * @returns Their providers' names.
 */
const namesOf = (leases: readonly PoolCandidate[]): string[] => leases.map((lease) => lease.provider.name);

describe('the pool balancer', () => {
  it('round-robin takes each target in turn', () => {
    const balancer = createPoolBalancer();
    const roundRobin = pool({ strategy: PoolStrategy.RoundRobin });
    const leases = [1, 2, 3, 4].map(() => balancer.acquire(roundRobin, TARGETS, undefined));
    expect(namesOf(leases)).toEqual(['a', 'b', 'c', 'a']);
  });

  it('least-busy takes the target with the fewest in flight, the first on a tie', () => {
    const balancer = createPoolBalancer();
    const leastBusy = pool();
    const first = balancer.acquire(leastBusy, TARGETS, undefined);
    const second = balancer.acquire(leastBusy, TARGETS, undefined);
    expect(namesOf([first, second])).toEqual(['a', 'b']);
    first.finish(TargetOutcome.Ok);
    expect(balancer.acquire(leastBusy, TARGETS, undefined).provider.name).toBe('a');
  });

  it('random takes the target the random number lands on', () => {
    const draws = [0.9, 0.1, 0.5];
    const balancer = createPoolBalancer(() => draws.shift() ?? 0);
    const random = pool({ strategy: PoolStrategy.Random });
    const leases = [1, 2, 3].map(() => balancer.acquire(random, TARGETS, undefined));
    expect(namesOf(leases)).toEqual(['c', 'a', 'b']);
  });

  it('counts each target in flight until its lease is finished, once', () => {
    const balancer = createPoolBalancer();
    const lease = balancer.acquire(pool(), TARGETS, undefined);
    expect(balancer.loadOf('a', 'm').inFlight).toBe(1);
    lease.finish(TargetOutcome.Ok);
    lease.finish(TargetOutcome.Ok);
    expect(balancer.loadOf('a', 'm').inFlight).toBe(0);
  });

  it('keeps how the last request to a target went, and when', () => {
    const at = new Date('2026-12-10T12:00:00Z');
    const balancer = createPoolBalancer(Math.random, () => at);
    expect(balancer.loadOf('a', 'm')).toEqual({ inFlight: 0, lastOutcome: null, lastOutcomeAt: null });
    balancer.acquire(pool(), TARGETS, undefined).finish(TargetOutcome.Failed);
    expect(balancer.loadOf('a', 'm')).toEqual({ inFlight: 0, lastOutcome: TargetOutcome.Failed, lastOutcomeAt: at });
    balancer.acquire(pool(), TARGETS, undefined).finish(null);
    expect(balancer.loadOf('a', 'm').lastOutcome).toBe(TargetOutcome.Failed);
  });

  it('sends a sticky key to the same target every time, whatever the strategy says', () => {
    const balancer = createPoolBalancer();
    const sticky = pool({ affinity: PoolAffinity.Sticky, strategy: PoolStrategy.RoundRobin });
    const keys = Array.from({ length: KEY_COUNT }, (_, index) => `session-${index}`);
    const firstPicks = keys.map((key) => balancer.acquire(sticky, TARGETS, key).provider.name);
    const secondPicks = keys.map((key) => balancer.acquire(sticky, TARGETS, key).provider.name);
    expect(secondPicks).toEqual(firstPicks);
    expect(new Set(firstPicks).size).toBeGreaterThan(1);
  });

  it('moves only the keys of a target that leaves', () => {
    const balancer = createPoolBalancer();
    const sticky = pool({ affinity: PoolAffinity.Sticky });
    const keys = Array.from({ length: KEY_COUNT }, (_, index) => `session-${index}`);
    const before = keys.map((key) => balancer.acquire(sticky, TARGETS, key).provider.name);
    const after = keys.map((key) => balancer.acquire(sticky, TARGETS.slice(0, 2), key).provider.name);
    for (const [index, name] of before.entries()) {
      if (name !== 'c') {
        expect(after[index]).toBe(name);
      }
    }
  });

  it('places a request with no key by the strategy, sticky or not', () => {
    const balancer = createPoolBalancer();
    const sticky = pool({ affinity: PoolAffinity.Sticky, strategy: PoolStrategy.RoundRobin });
    const leases = [1, 2].map(() => balancer.acquire(sticky, TARGETS, undefined));
    expect(namesOf(leases)).toEqual(['a', 'b']);
  });

  it("passes a sticky key's target over once it runs past the load factor, to the next the key ranks", () => {
    const balancer = createPoolBalancer();
    const bounded = pool({ affinity: PoolAffinity.Sticky, maxLoadFactor: 1 });
    const home = balancer.acquire(bounded, TARGETS, 'session').provider.name;
    // With one in flight on its home and none elsewhere, a factor of 1 allows ceil(2 / 3) = 1 per target.
    const next = balancer.acquire(bounded, TARGETS, 'session').provider.name;
    expect(next).not.toBe(home);
    const unbounded = createPoolBalancer();
    const free = pool({ affinity: PoolAffinity.Sticky });
    unbounded.acquire(free, TARGETS, 'session');
    expect(unbounded.acquire(free, TARGETS, 'session').provider.name).toBe(home);
  });
});

describe('outcomeOf', () => {
  it('fails a 5xx and a 429, and passes anything else', () => {
    expect([200, 400, 404, 429, 500, 502, 504].map(outcomeOf)).toEqual([
      TargetOutcome.Ok,
      TargetOutcome.Ok,
      TargetOutcome.Ok,
      TargetOutcome.Failed,
      TargetOutcome.Failed,
      TargetOutcome.Failed,
      TargetOutcome.Failed,
    ]);
  });
});
