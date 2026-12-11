import {
  AttachAnswer,
  answerOf,
  canAttach,
  decodeChunk,
  encodeKeys,
  type FetchLike,
  fitSize,
  followTerminal,
  runDoor,
  sendKeys,
  sendResize,
  terminalNameOf,
} from '../../web/terminal/attach-client.ts';

/** What a fake fetch was asked. */
interface Call {
  url: string;
  init: RequestInit | undefined;
}

/**
 * A fetch that answers every call with the same status, and a body of the chunks given.
 *
 * @param status - The status.
 * @param [chunks] - The body.
 * @returns The fetch, and the calls it heard.
 */
function fakeFetch(status: number, chunks: readonly string[] = []): { fetchImpl: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const encoder = new TextEncoder();
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const body =
      status === 204
        ? null
        : new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of chunks) {
                controller.enqueue(encoder.encode(chunk));
              }
              controller.close();
            },
          });
    return new Response(body, { status });
  };
  return { fetchImpl, calls };
}

describe('the attach doors', () => {
  it('names each door of a run', () => {
    expect(runDoor('a b', 'terminal')).toBe('/runs/a%20b/terminal');
  });

  it('reads what a door answered', () => {
    expect(answerOf(204)).toBe(AttachAnswer.Ok);
    expect(answerOf(404)).toBe(AttachAnswer.UnknownRun);
    expect(answerOf(409)).toBe(AttachAnswer.WorkerOffline);
    expect(answerOf(500)).toBe(AttachAnswer.Failed);
  });

  it('round-trips keys as UTF-8 base64', () => {
    const keys = encodeKeys('é\r');
    expect(keys).toBe(btoa('\xc3\xa9\r'));
    expect([...decodeChunk(keys)]).toEqual([0xc3, 0xa9, 0x0d]);
  });

  it('posts keys and a size, and says how the door answered', async () => {
    const { fetchImpl, calls } = fakeFetch(204);
    expect(await sendKeys('r1', 'a', fetchImpl)).toBe(AttachAnswer.Ok);
    expect(await sendResize('r1', { cols: 80, rows: 24 }, fetchImpl)).toBe(AttachAnswer.Ok);
    expect(calls.map((call) => [call.url, call.init?.method, call.init?.body])).toEqual([
      ['/runs/r1/keys', 'POST', JSON.stringify({ data: btoa('a') })],
      ['/runs/r1/resize', 'POST', JSON.stringify({ cols: 80, rows: 24 })],
    ]);
    expect(await sendKeys('r1', 'a', fakeFetch(409).fetchImpl)).toBe(AttachAnswer.WorkerOffline);
    const broken: FetchLike = () => Promise.reject(new Error('offline'));
    expect(await sendKeys('r1', 'a', broken)).toBe(AttachAnswer.Failed);
  });
});

describe('followTerminal', () => {
  it('writes each chunk in order, across reads, and hears the end', async () => {
    const llo = btoa('llo');
    const { fetchImpl, calls } = fakeFetch(200, [
      `data: ${btoa('he')}\n\ndata: ${llo.slice(0, 2)}`,
      `${llo.slice(2)}\n\n: ping\n\n`,
    ]);
    const bytes: number[] = [];
    await new Promise<void>((resolve, reject) => {
      followTerminal(
        'r1',
        { onBytes: (chunk) => bytes.push(...chunk), onEnd: resolve, onError: (answer) => reject(new Error(answer)) },
        fetchImpl,
      );
    });
    expect(calls[0]?.url).toBe('/runs/r1/terminal');
    expect(new TextDecoder().decode(new Uint8Array(bytes))).toBe('hello');
  });

  it('says a run the app does not know', async () => {
    const answer = await new Promise<AttachAnswer>((resolve) => {
      followTerminal('gone', { onBytes: () => {}, onEnd: () => {}, onError: resolve }, fakeFetch(404).fetchImpl);
    });
    expect(answer).toBe(AttachAnswer.UnknownRun);
  });
});

describe('fitSize', () => {
  it('fits whole characters, never fewer than a small terminal', () => {
    expect(fitSize({ width: 805, height: 410 }, { width: 10, height: 20 })).toEqual({ cols: 80, rows: 20 });
    expect(fitSize({ width: 10, height: 10 }, { width: 10, height: 20 })).toEqual({ cols: 20, rows: 5 });
    expect(fitSize({ width: 800, height: 400 }, { width: 0, height: 0 })).toEqual({ cols: 20, rows: 5 });
  });
});

describe('canAttach', () => {
  it("offers a claude run while its worker keeps its terminal open, whatever the run's status", () => {
    expect(canAttach({ harness: 'claude', status: 'completed', terminalOpen: true })).toBe(true);
    expect(canAttach({ harness: 'claude', status: 'running', terminalOpen: false })).toBe(false);
    expect(canAttach({ harness: 'agent-core', status: 'running', terminalOpen: true })).toBe(false);
    expect(canAttach(undefined)).toBe(false);
  });

  it('offers an opencode run while it runs, or while its kept terminal is open', () => {
    expect(canAttach({ harness: 'opencode', status: 'running', terminalOpen: false })).toBe(true);
    expect(canAttach({ harness: 'opencode', status: 'completed', terminalOpen: true })).toBe(true);
    expect(canAttach({ harness: 'opencode', status: 'completed', terminalOpen: false })).toBe(false);
  });

  it('names the terminal after its harness', () => {
    expect(terminalNameOf('claude')).toBe('Claude Code');
    expect(terminalNameOf('opencode')).toBe('opencode');
  });
});
