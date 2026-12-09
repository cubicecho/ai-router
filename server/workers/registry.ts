import type { ChannelMessage } from '../../protocol/worker.ts';
import { type LiveBus, topics } from '../tasks/live.ts';

/** The app's end of a worker's open channel. */
export interface WorkerChannel {
  /**
   * Writes one message on it.
   *
   * @param message - What to say.
   */
  send(message: ChannelMessage): void;
  /** Ends it: a newer channel replaced it, or the app is stopping. */
  close(): void;
}

/** What the registry calls when a worker stayed away past its grace. */
export type GoneListener = (workerId: string) => void;

/**
 * The workers whose channel is open now, and the grace each one that dropped gets to come back.
 *
 * @remarks
 * In memory, so one process: a second replica would not see the other's channels. That is the MVP's limit, with the
 * live bus's.
 */
export interface WorkerRegistry {
  /**
   * Makes a channel the worker's one channel, closing an older one, and ends any grace it was in.
   *
   * @param workerId - The worker.
   * @param channel - Its new channel.
   * @returns What to call when this channel closes. It does nothing once a newer channel replaced it.
   */
  connect(workerId: string, channel: WorkerChannel): () => void;
  /**
   * Whether a worker's channel is open now.
   *
   * @param workerId - The worker.
   * @returns True while it is.
   */
  isOnline(workerId: string): boolean;
  /**
   * The workers online now.
   *
   * @returns Their ids.
   */
  online(): string[];
  /**
   * Sends a worker one message.
   *
   * @param workerId - The worker.
   * @param message - What to say.
   * @returns False when it is offline, so nothing was sent.
   */
  send(workerId: string, message: ChannelMessage): boolean;
  /**
   * Starts a worker's grace, as if its channel had just closed: at boot, for a worker the last process left runs on.
   * Does nothing for a worker online now or already in its grace.
   *
   * @param workerId - The worker.
   */
  startGrace(workerId: string): void;
  /** Clears every grace timer and closes every channel, at shutdown. */
  stop(): void;
}

/** What the registry is built with. */
export interface RegistryOptions {
  live: LiveBus;
  /** How long a worker gets to come back. */
  graceMs: number;
  /** Told a worker stayed away past its grace. */
  onGone: GoneListener;
}

/**
 * Builds a registry with no worker online.
 *
 * @param options - The bus presence goes out on, the grace, and who hears a worker is gone.
 * @returns The registry.
 */
export function createWorkerRegistry({ live, graceMs, onGone }: RegistryOptions): WorkerRegistry {
  const channels = new Map<string, WorkerChannel>();
  const graces = new Map<string, NodeJS.Timeout>();

  const endGrace = (workerId: string): void => {
    clearTimeout(graces.get(workerId));
    graces.delete(workerId);
  };
  const startGrace = (workerId: string): void => {
    if (channels.has(workerId) || graces.has(workerId)) {
      return;
    }
    const timer = setTimeout(() => {
      graces.delete(workerId);
      if (!channels.has(workerId)) {
        onGone(workerId);
      }
    }, graceMs);
    // A grace never holds the process open on its own.
    timer.unref();
    graces.set(workerId, timer);
  };

  return {
    connect: (workerId, channel) => {
      endGrace(workerId);
      const older = channels.get(workerId);
      channels.set(workerId, channel);
      older?.close();
      if (older === undefined) {
        live.publish(topics.presence(), { workerId, online: true });
      }
      return () => {
        if (channels.get(workerId) !== channel) {
          return;
        }
        channels.delete(workerId);
        live.publish(topics.presence(), { workerId, online: false });
        startGrace(workerId);
      };
    },
    isOnline: (workerId) => channels.has(workerId),
    online: () => [...channels.keys()],
    send: (workerId, message) => {
      const channel = channels.get(workerId);
      if (channel === undefined) {
        return false;
      }
      channel.send(message);
      return true;
    },
    startGrace,
    stop: () => {
      for (const timer of graces.values()) {
        clearTimeout(timer);
      }
      graces.clear();
      for (const channel of channels.values()) {
        channel.close();
      }
      channels.clear();
    },
  };
}
