import { parse } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestError } from '../../web/lib/gql.ts';
import { type SubscriptionHandlers, subscribe } from '../../web/lib/subscribe.ts';

// A subscription is graphql-yoga's server-sent events, streamed through the server; a refusal is a plain answer.

const DOCUMENT = parse('subscription RunEvents($id: ID!) { runEvents(id: $id) { kind } }');
const EVENT_STREAM = { 'content-type': 'text/event-stream' };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What a subscription's handlers heard, and a promise that settles when it ended. */
interface Heard {
  handlers: SubscriptionHandlers<unknown>;
  results: unknown[];
  ended: Promise<{ how: 'complete' } | { how: 'error'; error: unknown }>;
}

/**
 * Builds handlers that record what they hear.
 *
 * @returns The handlers, the results heard in order, and how the subscription ended.
 */
function listen(): Heard {
  const results: unknown[] = [];
  let end: (value: Awaited<Heard['ended']>) => void = () => {};
  const ended = new Promise<Awaited<Heard['ended']>>((resolve) => {
    end = resolve;
  });
  const handlers = {
    onNext: (data: unknown) => results.push(data),
    onComplete: () => end({ how: 'complete' }),
    onError: (error: unknown) => end({ how: 'error', error }),
  };
  return { handlers, results, ended };
}

/**
 * Lets every pending callback run.
 *
 * @returns Settles once the event loop has turned.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('subscribe', () => {
  it('hears each result of a stream in order, then its end', async () => {
    const body =
      'event: next\ndata: {"data":{"n":1}}\n\nevent: next\ndata: {"data":{"n":2}}\n\nevent: complete\ndata:\n\n';
    vi.stubGlobal('fetch', async () => new Response(body, { headers: EVENT_STREAM }));
    const heard = listen();

    subscribe('agent-router', DOCUMENT, { id: 'r1' }, heard.handlers);

    await expect(heard.ended).resolves.toEqual({ how: 'complete' });
    expect(heard.results).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('hears the end of a stream the server closed without a complete frame', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response('event: next\ndata: {"data":{"n":1}}\n\n', { headers: EVENT_STREAM }),
    );
    const heard = listen();

    subscribe('agent-router', DOCUMENT, { id: 'r1' }, heard.handlers);

    await expect(heard.ended).resolves.toEqual({ how: 'complete' });
  });

  it("hears a plain answer's refusal as an error with its code", async () => {
    const refusal = { errors: [{ message: 'Sign in first.', extensions: { code: 'UNAUTHENTICATED' } }] };
    vi.stubGlobal('fetch', async () => Response.json(refusal, { status: 401 }));
    const heard = listen();

    subscribe('agent-router', DOCUMENT, { id: 'r1' }, heard.handlers);

    const ended = await heard.ended;
    expect(ended).toMatchObject({ how: 'error', error: { code: 'UNAUTHENTICATED' } });
  });

  it('hears a plain answer with data as a stream that never opened', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ data: { runEvents: null } }));
    const heard = listen();

    subscribe('agent-router', DOCUMENT, { id: 'r1' }, heard.handlers);

    const ended = await heard.ended;
    expect(ended).toMatchObject({ how: 'error', error: expect.any(RequestError) });
  });

  it('calls nothing once it has been stopped', async () => {
    // As the browser's fetch does, the stream fails once the request is aborted.
    let push: (text: string) => void = () => {};
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (text) => controller.enqueue(new TextEncoder().encode(text));
          init.signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
        },
      });
      return new Response(stream, { headers: EVENT_STREAM });
    });
    const onNext = vi.fn();
    const onError = vi.fn();
    const onComplete = vi.fn();
    const stop = subscribe('agent-router', DOCUMENT, { id: 'r1' }, { onNext, onError, onComplete });
    await settle();
    push('event: next\ndata: {"data":{"n":1}}\n\n');
    await settle();

    stop();
    await settle();

    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });
});
