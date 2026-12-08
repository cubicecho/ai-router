import { setTimeout as delay } from 'node:timers/promises';
import { errorMessage } from '@cubicecho/agent-core';
import { EventSourceParserStream } from 'eventsource-parser/stream';
import { type ChannelMessage, channelMessageSchema } from '../protocol/worker.ts';
import type { WorkerSettings } from './defaults.ts';

/** What the channel asks the app for. */
const EVENT_STREAM = 'text/event-stream';
/** What each failed dial multiplies the wait before the next by. */
const BACKOFF_FACTOR = 2;
/** Milliseconds in one second, for the log. */
const MS_PER_SECOND = 1000;

/** What the channel is opened with. */
export interface ChannelOptions {
  /**
   * Runs before each dial: the hello.
   *
   * @returns The channel's URL, which names the worker id the hello answered.
   */
  hello: () => Promise<string>;
  /** Runs each time the channel is open, before its messages are read. */
  onOpen: () => void;
  /** Hears each message, in order. */
  onMessage: (message: ChannelMessage) => void;
  /** Makes the requests. */
  fetch: typeof globalThis.fetch;
  /** The waits between dials, and how long a silent channel lasts. */
  settings: Pick<WorkerSettings, 'reconnectMinMs' | 'reconnectMaxMs' | 'silentChannelMs'>;
}

/** The channel, dialled again whenever it drops. */
export interface Channel {
  /**
   * Stops dialling and drops the channel.
   *
   * @returns Resolves once the loop has ended.
   */
  close(): Promise<void>;
}

/**
 * Reads one server-sent event as a channel message.
 *
 * @param data - The event's data: JSON.
 * @returns The message, or undefined for one this worker can't read, which is logged.
 */
export function parseChannelMessage(data: string): ChannelMessage | undefined {
  let body: unknown;
  try {
    body = JSON.parse(data);
  } catch {
    console.warn('[ai-router-worker] ignoring a channel event whose data is not JSON');
    return undefined;
  }
  const parsed = channelMessageSchema.safeParse(body);
  if (!parsed.success) {
    console.warn(`[ai-router-worker] ignoring a channel message it can't read: ${data}`);
    return undefined;
  }
  return parsed.data;
}

/**
 * Says hello, dials the app's channel and keeps it open: each drop says hello and dials again, after a wait that
 * doubles up to a cap.
 *
 * @param options - The hello, who hears the channel, and the settings.
 * @returns The channel.
 *
 * @remarks
 * Nothing on the channel, a heartbeat included, for `silentChannelMs` drops it as dead.
 */
export function openChannel(options: ChannelOptions): Channel {
  const { hello, onOpen, onMessage, fetch, settings } = options;
  const stopping = new AbortController();

  /**
   * Holds one connection open until it drops.
   *
   * @returns Why it dropped, and whether it got as far as opening.
   */
  const hold = async (): Promise<{ reason: string; opened: boolean }> => {
    let opened = false;
    const connection = new AbortController();
    let watchdog: NodeJS.Timeout | undefined;
    const heard = (): void => {
      clearTimeout(watchdog);
      watchdog = setTimeout(
        () => connection.abort(new Error(`nothing on the channel for ${settings.silentChannelMs / MS_PER_SECOND}s`)),
        settings.silentChannelMs,
      );
    };
    const signal = AbortSignal.any([stopping.signal, connection.signal]);
    try {
      const url = await hello();
      heard();
      const response = await fetch(url, { headers: { accept: EVENT_STREAM }, signal });
      const { body } = response;
      if (!response.ok || body === null) {
        await body?.cancel();
        return { reason: `the app answered ${response.status}`, opened };
      }
      opened = true;
      onOpen();
      const events = body
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(new EventSourceParserStream({ onComment: heard }));
      for await (const event of events) {
        heard();
        const message = parseChannelMessage(event.data);
        if (message !== undefined) {
          onMessage(message);
        }
      }
      return { reason: 'the app closed the channel', opened };
    } catch (error) {
      const reason = connection.signal.aborted ? connection.signal.reason : error;
      return { reason: errorMessage(reason), opened };
    } finally {
      clearTimeout(watchdog);
      connection.abort();
    }
  };

  const loop = async (): Promise<void> => {
    let waitMs = settings.reconnectMinMs;
    while (!stopping.signal.aborted) {
      const { reason, opened } = await hold();
      if (stopping.signal.aborted) {
        return;
      }
      // A channel that opened has dropped, rather than failed to dial: start the waits again from the shortest.
      if (opened) {
        waitMs = settings.reconnectMinMs;
      }
      console.warn(`[ai-router-worker] the channel dropped: ${reason}. Dialling again in ${waitMs / MS_PER_SECOND}s.`);
      await delay(waitMs, undefined, { signal: stopping.signal }).catch(() => undefined);
      waitMs = Math.min(waitMs * BACKOFF_FACTOR, settings.reconnectMaxMs);
    }
  };
  const done = loop();

  return {
    close: async () => {
      stopping.abort();
      await done;
    },
  };
}
