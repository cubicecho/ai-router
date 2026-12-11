import { createHash } from 'node:crypto';
import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Pool } from '../db/tables/pools.ts';
import type { Provider } from '../db/tables/providers.ts';
import { PoolAffinity, PoolStrategy, TargetOutcome } from './vocabulary.ts';

// Picks which of a pool's targets serves each request, and keeps, in memory, the requests each target has in flight
// and how the last one sent to it went. A restart forgets both.

/** Bytes of a hash read as a target's score: six fit a safe integer. */
const SCORE_BYTES = 6;

/** A pool target whose provider is on, so a request can go to it. */
export interface PoolCandidate {
  provider: Provider;
  /** The model as the provider names it. */
  model: string;
}

/** The target picked for one request. Its in-flight slot is held until `finish` is called. */
export interface PoolLease extends PoolCandidate {
  /**
   * Frees the slot and keeps how the request went; calling it again does nothing.
   *
   * @param outcome - How it went; null when it can't be told (the caller left), so the last outcome stays.
   */
  finish: (outcome: TargetOutcome | null) => void;
}

/** What the balancer knows of one target now. */
export interface TargetLoad {
  /** The requests sent to it that have not finished. */
  inFlight: number;
  /** How the last request sent to it went; null when none has finished since the app started. */
  lastOutcome: TargetOutcome | null;
  /** When that request finished; null with it. */
  lastOutcomeAt: Date | null;
}

/** Picks a pool's targets, and counts what each has in flight. */
export interface PoolBalancer {
  /**
   * Picks the target for one request and holds a slot on it.
   *
   * @param pool - The pool the request named.
   * @param candidates - Its targets whose provider is on, in the pool's order; at least one.
   * @param key - The request's affinity key; undefined when it has none.
   * @returns The target, with `finish` to call when the answer ends.
   */
  acquire: (pool: Pool, candidates: readonly PoolCandidate[], key: string | undefined) => PoolLease;
  /**
   * Tells what one target has in flight and how its last request went.
   *
   * @param providerId - The target's provider.
   * @param model - The model as the provider names it.
   * @returns Its load.
   */
  loadOf: (providerId: string, model: string) => TargetLoad;
}

/** What a strategy reads to pick a candidate. */
interface StrategyInput {
  /** The requests in flight to each candidate, in candidate order. */
  loads: readonly number[];
  /** How many requests this pool's round-robin has placed before this one. */
  turn: number;
  /** A number in [0, 1). */
  random: () => number;
}

/** How each strategy picks a candidate's index, given at least one. */
const PICK_BY_STRATEGY = {
  [PoolStrategy.RoundRobin]: ({ loads, turn }) => turn % loads.length,
  [PoolStrategy.LeastBusy]: ({ loads }) => loads.indexOf(Math.min(...loads)),
  [PoolStrategy.Random]: ({ loads, random }) => Math.floor(random() * loads.length),
} satisfies Record<PoolStrategy, (input: StrategyInput) => number>;

/** How the last request to a target went, and when. */
interface LastOutcome {
  outcome: TargetOutcome;
  at: Date;
}

/**
 * The key a target's counts are kept under: its provider and model, so pools that share a target share its load.
 *
 * @param providerId - The provider's id.
 * @param model - The model as the provider names it.
 * @returns The key.
 */
function targetKey(providerId: string, model: string): string {
  return `${providerId}\n${model}`;
}

/**
 * Scores a target for a key (rendezvous hashing); the same pair always scores the same.
 *
 * @param key - The request's affinity key.
 * @param target - The target.
 * @returns A whole number; the highest-scoring target is the key's own.
 */
function rendezvousScore(key: string, target: PoolCandidate): number {
  return createHash('sha256')
    .update(key)
    .update('\n')
    .update(target.provider.id)
    .update('\n')
    .update(target.model)
    .digest()
    .readUIntBE(0, SCORE_BYTES);
}

/**
 * Picks the candidate a key ranks highest, passing over one that runs over the pool's `maxLoadFactor` times its
 * average in-flight.
 *
 * @param pool - The pool, for its `maxLoadFactor`.
 * @param candidates - The candidates.
 * @param loads - The requests in flight to each.
 * @param key - The request's affinity key.
 * @returns The candidate's index.
 *
 * @remarks
 * Counting this request, a target may hold up to `ceil(factor × (in flight + 1) / targets)`. With a factor of at least
 * one, some target always has room, so the key's ranking only ever moves a request down to the next.
 */
function pickSticky(pool: Pool, candidates: readonly PoolCandidate[], loads: readonly number[], key: string): number {
  const ranked = candidates
    .map((candidate, index) => ({ index, score: rendezvousScore(key, candidate) }))
    .sort((a, b) => b.score - a.score);
  const factor = pool.maxLoadFactor;
  if (factor === null) {
    return ranked[0]?.index ?? 0;
  }
  const total = loads.reduce((sum, load) => sum + load, 0);
  const capacity = Math.ceil((factor * (total + 1)) / candidates.length);
  const withRoom = ranked.find(({ index }) => (loads[index] ?? 0) < capacity);
  return withRoom?.index ?? ranked[0]?.index ?? 0;
}

/**
 * Makes a balancer with nothing in flight and nothing seen.
 *
 * @param random - Returns a number in [0, 1); the random strategy reads it.
 * @param now - Tells the time an outcome is kept at.
 * @returns The balancer.
 */
export function createPoolBalancer(
  random: () => number = Math.random,
  now: () => Date = () => new Date(),
): PoolBalancer {
  const inFlight = new Map<string, number>();
  const turns = new Map<string, number>();
  const outcomes = new Map<string, LastOutcome>();

  const countOf = (key: string): number => inFlight.get(key) ?? 0;

  const pickByStrategy = (pool: Pool, loads: readonly number[]): number => {
    const turn = turns.get(pool.id) ?? 0;
    if (pool.strategy === PoolStrategy.RoundRobin) {
      turns.set(pool.id, turn + 1);
    }
    return PICK_BY_STRATEGY[pool.strategy]({ loads, turn, random });
  };

  const hold = (target: PoolCandidate): PoolLease => {
    const key = targetKey(target.provider.id, target.model);
    inFlight.set(key, countOf(key) + 1);
    let isHeld = true;
    const finish = (outcome: TargetOutcome | null): void => {
      if (!isHeld) {
        return;
      }
      isHeld = false;
      const remaining = countOf(key) - 1;
      if (remaining > 0) {
        inFlight.set(key, remaining);
      } else {
        inFlight.delete(key);
      }
      if (outcome !== null) {
        outcomes.set(key, { outcome, at: now() });
      }
    };
    return { ...target, finish };
  };

  return {
    acquire: (pool, candidates, key) => {
      const loads = candidates.map(({ provider, model }) => countOf(targetKey(provider.id, model)));
      const isSticky = pool.affinity === PoolAffinity.Sticky && key !== undefined;
      const index = isSticky ? pickSticky(pool, candidates, loads, key) : pickByStrategy(pool, loads);
      const chosen = candidates[index] ?? candidates[0];
      if (chosen === undefined) {
        throw new Error(`Pool "${pool.name}" has no target to send a request to.`);
      }
      return hold(chosen);
    },
    loadOf: (providerId, model) => {
      const key = targetKey(providerId, model);
      const last = outcomes.get(key);
      return { inFlight: countOf(key), lastOutcome: last?.outcome ?? null, lastOutcomeAt: last?.at ?? null };
    },
  };
}

/**
 * Tells how a request went from the status its caller was answered with.
 *
 * @param status - The HTTP status: the provider's, or the door's 502 or 504 when the provider failed.
 * @returns Failed for a 5xx or a 429, ok for anything else.
 */
export function outcomeOf(status: number): TargetOutcome {
  const isFailure = status === HttpStatus.TooManyRequests || status >= HttpStatus.InternalServerError;
  return isFailure ? TargetOutcome.Failed : TargetOutcome.Ok;
}
