import { createTerminalBuffers, type TerminalFollower } from '../../server/runs/terminals.ts';

/** A follower that keeps what it was told. */
function recorder(): TerminalFollower & { text(): string; ended: boolean } {
  const chunks: Uint8Array[] = [];
  const follower = {
    ended: false,
    data: (bytes: Uint8Array) => {
      chunks.push(bytes);
    },
    end: () => {
      follower.ended = true;
    },
    text: () => Buffer.concat(chunks).toString('utf8'),
  };
  return follower;
}

const bytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

describe('terminal buffers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('replays what a run printed to whoever attaches, then tells them each new chunk', () => {
    const buffers = createTerminalBuffers({ bufferBytes: 1024, dropAfterQuietMs: 60_000 });
    buffers.write('run-1', 'task-1', bytes('hello '));
    const follower = recorder();
    buffers.follow('run-1', follower);
    expect(follower.text()).toBe('hello ');
    buffers.write('run-1', 'task-1', bytes('world'));
    expect(follower.text()).toBe('hello world');
    buffers.stop();
    expect(follower.ended).toBe(true);
  });

  it('keeps only the newest bytes, trimming the oldest chunk', () => {
    const buffers = createTerminalBuffers({ bufferBytes: 8, dropAfterQuietMs: 60_000 });
    buffers.write('run-1', 'task-1', bytes('abcdef'));
    buffers.write('run-1', 'task-1', bytes('ghij'));
    buffers.write('run-1', 'task-1', bytes('kl'));
    const follower = recorder();
    buffers.follow('run-1', follower);
    expect(follower.text()).toBe('efghijkl');
    buffers.stop();
  });

  it('stops telling a follower once they detach', () => {
    const buffers = createTerminalBuffers({ bufferBytes: 1024, dropAfterQuietMs: 60_000 });
    const follower = recorder();
    const detach = buffers.follow('run-1', follower);
    detach();
    buffers.write('run-1', 'task-1', bytes('unseen'));
    expect(follower.text()).toBe('');
    buffers.stop();
    expect(follower.ended).toBe(false);
  });

  it("lets a later run of the task take the terminal over, starting from the older run's screen", () => {
    const buffers = createTerminalBuffers({ bufferBytes: 1024, dropAfterQuietMs: 60_000 });
    buffers.write('run-1', 'task-1', bytes('first '));
    const older = recorder();
    buffers.follow('run-1', older);
    buffers.write('run-2', 'task-1', bytes('second'));
    expect(older.ended).toBe(true);
    const newer = recorder();
    buffers.follow('run-2', newer);
    expect(newer.text()).toBe('first second');
    buffers.stop();
  });

  it('keeps the terminals of different tasks apart', () => {
    const buffers = createTerminalBuffers({ bufferBytes: 1024, dropAfterQuietMs: 60_000 });
    buffers.write('run-1', 'task-1', bytes('one'));
    buffers.write('run-2', 'task-2', bytes('two'));
    const follower = recorder();
    buffers.follow('run-1', follower);
    expect(follower.text()).toBe('one');
    expect(follower.ended).toBe(false);
    buffers.stop();
  });

  it('drops a buffer that has been quiet too long, ending its followers', () => {
    vi.useFakeTimers();
    const buffers = createTerminalBuffers({ bufferBytes: 1024, dropAfterQuietMs: 1_000 });
    buffers.write('run-1', 'task-1', bytes('before'));
    const follower = recorder();
    buffers.follow('run-1', follower);
    vi.advanceTimersByTime(900);
    buffers.write('run-1', 'task-1', bytes(' still'));
    vi.advanceTimersByTime(900);
    expect(follower.ended).toBe(false);
    vi.advanceTimersByTime(200);
    expect(follower.ended).toBe(true);
    const later = recorder();
    buffers.follow('run-1', later);
    expect(later.text()).toBe('');
    buffers.stop();
  });
});
