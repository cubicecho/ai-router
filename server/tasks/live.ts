import { EventEmitter, on } from 'node:events';
import type { Task } from '../db/tables/tasks.ts';

/** A run event as stored, and as `runEventAdded` serves it. */
export interface RunEventRow {
  runId: string;
  seq: number;
  kind: string;
  data: unknown;
  createdAt: Date;
}

/** A worker came online or went away. */
export interface WorkerPresence {
  workerId: string;
  online: boolean;
}

/** What each kind of topic carries. */
interface Payloads {
  task: Task;
  runEvent: RunEventRow;
  presence: WorkerPresence;
  terminal: Uint8Array;
}

/** A topic on the bus: a kind, and the key its listeners follow. */
export interface Topic<Kind extends keyof Payloads> {
  kind: Kind;
  name: string;
}

/** The event every follower ends on. Every topic's name has a colon, so none can be it. */
const CLOSE = 'end-all';

/** The topics. */
export const topics = {
  /** Any task of a space changed status or title. */
  tasksOf: (spaceId: string): Topic<'task'> => ({ kind: 'task', name: `task:${spaceId}` }),
  /** A run of the task said something. */
  runEventsOf: (taskId: string): Topic<'runEvent'> => ({ kind: 'runEvent', name: `run-events:${taskId}` }),
  /** Every worker's presence. */
  presence: (): Topic<'presence'> => ({ kind: 'presence', name: 'workers:presence' }),
  /** A run's raw terminal output. Step 4's Attach follows it. */
  terminalOf: (runId: string): Topic<'terminal'> => ({ kind: 'terminal', name: `terminal:${runId}` }),
} as const;

/**
 * The app's in-process bus: what changed, for GraphQL subscriptions and for whoever waits on a task.
 *
 * @remarks
 * In memory, so one process. A second replica would need a shared bus, and the worker registry is in memory too.
 * Everything worth keeping is in a row before it is published; the bus only tells.
 */
export interface LiveBus {
  /**
   * Tells every listener of a topic.
   *
   * @param topic - The topic.
   * @param payload - What happened.
   */
  publish<Kind extends keyof Payloads>(topic: Topic<Kind>, payload: Payloads[Kind]): void;
  /**
   * Hears a topic.
   *
   * @param topic - The topic.
   * @param listener - Told each payload, in order.
   * @returns What stops it hearing.
   */
  listen<Kind extends keyof Payloads>(topic: Topic<Kind>, listener: (payload: Payloads[Kind]) => void): () => void;
  /**
   * Follows a topic as an async iterator, for a subscription. It hears from the moment of the call, buffering until
   * it is read.
   *
   * @param topic - The topic.
   * @param [signal] - Ends it, as a client that leaves does.
   * @returns The payloads, in order, until the signal or {@link LiveBus.endAll}.
   */
  follow<Kind extends keyof Payloads>(topic: Topic<Kind>, signal?: AbortSignal): AsyncIterableIterator<Payloads[Kind]>;
  /** Ends every follower, at shutdown, so each client reads a clean end. */
  endAll(): void;
}

/**
 * Builds a bus with nobody listening.
 *
 * @returns The bus.
 */
export function createLiveBus(): LiveBus {
  const emitter = new EventEmitter();
  // Every open subscription is a listener: there is no sensible ceiling.
  emitter.setMaxListeners(0);
  return {
    publish: (topic, payload) => {
      emitter.emit(topic.name, payload);
    },
    listen: (topic, listener) => {
      emitter.on(topic.name, listener);
      return () => {
        emitter.off(topic.name, listener);
      };
    },
    follow: <Kind extends keyof Payloads>(topic: Topic<Kind>, signal?: AbortSignal) => {
      // `on` attaches its listener now, so nothing published between this call and the first read is lost.
      const events = on(emitter, topic.name, { close: [CLOSE], ...(signal === undefined ? {} : { signal }) });
      const ended: IteratorReturnResult<undefined> = { done: true, value: undefined };
      const iterator: AsyncIterableIterator<Payloads[Kind]> = {
        next: async () => {
          try {
            const result = await events.next();
            return result.done === true ? ended : { done: false, value: (result.value as [Payloads[Kind]])[0] };
          } catch (error) {
            // An abort is the client leaving: the end of the stream, not a failure.
            if (signal?.aborted === true) {
              return ended;
            }
            throw error;
          }
        },
        return: async () => {
          await events.return?.();
          return ended;
        },
        [Symbol.asyncIterator]: () => iterator,
      };
      return iterator;
    },
    endAll: () => {
      emitter.emit(CLOSE);
    },
  };
}
