import { TaskChangedDocument } from '../../web/__generated__/graphql.ts';
import { RequestError } from '../../web/lib/gql.ts';
import { readFrames } from '../../web/lib/sse.ts';
import { type FetchLike, subscribe } from '../../web/lib/subscribe.ts';

/**
 * A response whose body arrives in the chunks given.
 *
 * @param chunks - The body, piece by piece.
 * @param [contentType] - Its type.
 * @returns The response.
 */
function streamed(chunks: readonly string[], contentType = 'text/event-stream'): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': contentType } });
}

describe('readFrames', () => {
  it('splits whole frames, keeps the unfinished rest, and skips comments', () => {
    const read = readFrames(': ping\n\nevent: next\ndata: {"a":\ndata: 1}\n\nevent: next\r\ndata: {"b"');
    expect(read.frames).toEqual([{ event: 'next', data: '{"a":\n1}' }]);
    expect(read.rest).toBe('event: next\ndata: {"b"');
  });

  it('calls a frame with no event a message', () => {
    expect(readFrames('data: x\n\n').frames).toEqual([{ event: 'message', data: 'x' }]);
  });
});

describe('subscribe', () => {
  it('posts the subscription for a stream, and hears each result across chunks until complete', async () => {
    let sent: RequestInit | undefined;
    const fetchImpl: FetchLike = async (_url, init) => {
      sent = init;
      return streamed([
        'event: next\ndata: {"data":{"taskChanged":{"id":"1"}}}\n\nevent: ne',
        'xt\ndata: {"data":{"taskChanged":{"id":"2"}}}\n\n',
        'event: complete\ndata:\n\n',
      ]);
    };
    const seen: unknown[] = [];
    let opened = false;
    await new Promise<void>((resolve, reject) => {
      subscribe(
        TaskChangedDocument,
        { workspace: 'work' },
        {
          onOpen: () => {
            opened = true;
          },
          onNext: (data) => seen.push(data.taskChanged.id),
          onError: reject,
          onComplete: resolve,
        },
        fetchImpl,
      );
    });
    expect(opened).toBe(true);
    expect(seen).toEqual(['1', '2']);
    expect(new Headers(sent?.headers).get('accept')).toBe('text/event-stream');
    const body = JSON.parse(String(sent?.body));
    expect(body.variables).toEqual({ workspace: 'work' });
    expect(body.query).toContain('subscription TaskChanged');
  });

  it('reports a refusal the server answered as plain GraphQL', async () => {
    const fetchImpl: FetchLike = async () =>
      streamed(
        ['{"errors":[{"message":"There is no workspace","extensions":{"code":"NOT_FOUND"}}]}'],
        'application/json',
      );
    const error = await new Promise<unknown>((resolve) => {
      subscribe(
        TaskChangedDocument,
        { workspace: 'nope' },
        { onNext: () => {}, onError: resolve, onComplete: () => resolve(null) },
        fetchImpl,
      );
    });
    expect(error).toBeInstanceOf(RequestError);
    expect((error as RequestError).code).toBe('NOT_FOUND');
  });

  it('hears nothing once stopped', async () => {
    const fetchImpl: FetchLike = async () => streamed(['event: next\ndata: {"data":{"taskChanged":{"id":"1"}}}\n\n']);
    const seen: unknown[] = [];
    const stop = subscribe(
      TaskChangedDocument,
      { workspace: 'work' },
      { onNext: (data) => seen.push(data), onError: () => seen.push('error'), onComplete: () => seen.push('end') },
      fetchImpl,
    );
    stop();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(seen).toEqual([]);
  });
});
