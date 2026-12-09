import { EntryType, eventOf, mergeLive, type StoredRunEvent, timelineOf } from '../../web/runs/timeline.ts';

/**
 * A stored event.
 *
 * @param seq - Its place in the run.
 * @param data - What the worker reported.
 * @returns The row.
 */
function stored(seq: number, data: { kind: string } & Record<string, unknown>): StoredRunEvent {
  return { runId: 'r', seq, kind: data.kind, data, createdAt: '2026-01-01T00:00:00Z' };
}

describe('a run event as stored', () => {
  it('fills what the worker left out, and takes the time it was stored when it has none', () => {
    expect(eventOf(stored(3, { kind: 'output', text: 'hi' }))).toEqual({
      seq: 3,
      at: Date.parse('2026-01-01T00:00:00Z'),
      kind: 'output',
      text: 'hi',
      name: '',
      id: null,
      exchange: '',
      ok: null,
      usage: undefined,
      level: null,
      link: undefined,
      via: undefined,
      fields: null,
    });
    expect(eventOf(stored(1, { kind: 'turn', at: 42 })).at).toBe(42);
  });
});

describe('mergeLive', () => {
  it('keeps only the live events after the last one read, in order and once each', () => {
    const read = [stored(1, { kind: 'output', text: 'ab' }), stored(4, { kind: 'output', text: 'cd' })];
    const live = [
      stored(6, { kind: 'output', text: 'f' }),
      stored(3, { kind: 'output', text: 'c' }),
      stored(5, { kind: 'output', text: 'e' }),
      stored(5, { kind: 'output', text: 'e' }),
    ];
    expect(mergeLive(read, live).map((event) => event.seq)).toEqual([1, 4, 5, 6]);
  });
});

describe('timelineOf', () => {
  it('joins streamed text, pairs a call with its result, and keeps a failed call failed', () => {
    const events = [
      stored(1, { kind: 'thinking', text: 'hm' }),
      stored(2, { kind: 'output', text: 'Let me ' }),
      stored(3, { kind: 'output', text: 'look.' }),
      stored(4, { kind: 'tool-call', id: 'c1', name: 'read', text: '{"path":"a"}' }),
      stored(5, { kind: 'tool-call', id: 'c2', name: 'read', text: '{"path":"b"}' }),
      stored(6, { kind: 'tool-result', id: 'c2', name: 'read', text: 'nope', ok: false }),
      stored(7, { kind: 'tool-result', id: 'c1', name: 'read', text: 'A', ok: true }),
      stored(8, { kind: 'input', text: 'faster' }),
      stored(9, { kind: 'notice', text: 'retrying' }),
    ].map(eventOf);
    const entries = timelineOf(events);
    expect(entries.map((entry) => entry.type)).toEqual([
      EntryType.Thinking,
      EntryType.Output,
      EntryType.Tool,
      EntryType.Tool,
      EntryType.Input,
      EntryType.Note,
    ]);
    const [, output, first, second] = entries;
    expect(output?.type === EntryType.Output ? output.text : null).toBe('Let me look.');
    expect(first?.type === EntryType.Tool ? [first.result, first.ok] : null).toEqual(['A', true]);
    expect(second?.type === EntryType.Tool ? [second.result, second.ok] : null).toEqual(['nope', false]);
  });

  it('carries usage as figures', () => {
    const entries = timelineOf([
      eventOf(stored(1, { kind: 'usage', usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } })),
    ]);
    expect(entries[0]?.type === EntryType.Usage ? entries[0].usage.promptTokens : null).toBe(10);
  });

  it('draws no row for an exchange that returned, and the reason for one that failed', () => {
    const entries = timelineOf([
      eventOf(stored(1, { kind: 'exchange-end', outcome: 'returned', ok: true })),
      eventOf(stored(2, { kind: 'exchange-end', outcome: 'failed', ok: false, text: 'the model went away' })),
    ]);
    expect(entries).toEqual([expect.objectContaining({ type: EntryType.Note, text: 'the model went away' })]);
  });
});
