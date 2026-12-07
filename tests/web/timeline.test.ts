import { describe, expect, it } from 'vitest';
import { inputMessagesOf } from '../../web/runs/input.ts';
import { formatDuration, RUN_STATUS_CHOICES, shortError, statusOf } from '../../web/runs/shapes.ts';
import { type TimelineEvent, timelineOf } from '../../web/runs/timeline.ts';

// The run page draws agent-core's RunEvents as a timeline: live ones as they come, and stored ones, which are folded.

/**
 * Builds an event with every field a watcher receives.
 *
 * @param seq - Its place in the run.
 * @param fields - What sets it apart.
 * @returns The event.
 */
function event(seq: number, fields: Partial<TimelineEvent> & Pick<TimelineEvent, 'kind'>): TimelineEvent {
  return { seq, at: 1000 + seq, text: '', name: '', id: null, exchange: '', ok: null, usage: null, ...fields };
}

describe('timelineOf', () => {
  it('gathers streamed text into one entry per run of it', () => {
    const entries = timelineOf([
      event(1, { kind: 'turn', text: 'turn 1' }),
      event(2, { kind: 'thinking', text: 'Let me ' }),
      event(3, { kind: 'thinking', text: 'look.' }),
      event(4, { kind: 'output', text: 'Hello ' }),
      event(5, { kind: 'output', text: 'there.' }),
    ]);
    expect(entries.map((entry) => entry.type)).toEqual(['turn', 'thinking', 'output']);
    expect(entries[1]).toMatchObject({ text: 'Let me look.', key: 2 });
    expect(entries[2]).toMatchObject({ text: 'Hello there.', key: 4 });
  });

  it('draws stored events, each stretch folded under its last seq, as it draws the deltas', () => {
    const deltas = [
      event(1, { kind: 'turn', text: 'turn 1' }),
      event(2, { kind: 'thinking', text: 'Let me ' }),
      event(3, { kind: 'thinking', text: 'look.' }),
      event(4, { kind: 'output', text: 'Hello ' }),
      event(5, { kind: 'output', text: 'there.' }),
      event(6, { kind: 'done', ok: true }),
    ];
    const folded = [
      event(1, { kind: 'turn', text: 'turn 1' }),
      event(3, { kind: 'thinking', text: 'Let me look.' }),
      event(5, { kind: 'output', text: 'Hello there.' }),
      event(6, { kind: 'done', ok: true }),
    ];
    // A page that opens mid-stretch gets the stored part folded, then the rest live.
    const joined = [event(4, { kind: 'output', text: 'Hello ' }), event(5, { kind: 'output', text: 'there.' })];
    const mixed = [...folded.slice(0, 2), ...joined, folded[3] ?? event(6, { kind: 'done' })];
    const shown = (events: TimelineEvent[]) =>
      timelineOf(events).map((entry) => [entry.type, 'text' in entry ? entry.text : '']);
    expect(shown(folded)).toEqual(shown(deltas));
    expect(shown(mixed)).toEqual(shown(deltas));
  });

  it('joins each tool call to its result and log lines by the call id', () => {
    const entries = timelineOf([
      event(1, { kind: 'tool-call', name: 'fs__read', id: 'a', text: '{"path":"x"}' }),
      event(2, { kind: 'tool-call', name: 'fs__read', id: 'b', text: '{"path":"y"}' }),
      event(3, { kind: 'server-log', name: 'fs__read', id: 'a', level: 'warning', text: 'slow disk' }),
      event(4, { kind: 'tool-result', name: 'fs__read', id: 'b', ok: false, text: 'no such file' }),
      event(5, { kind: 'tool-result', name: 'fs__read', id: 'a', ok: true, text: 'contents' }),
    ]);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      type: 'tool',
      args: '{"path":"x"}',
      result: 'contents',
      ok: true,
      logs: [{ level: 'warning', text: 'slow disk' }],
    });
    expect(entries[1]).toMatchObject({ type: 'tool', result: 'no such file', ok: false });
  });

  it("puts a called agent's steps and its run under the call, and other notices on their own", () => {
    const entries = timelineOf([
      event(1, { kind: 'notice', text: 'a tool was left out' }),
      event(2, { kind: 'tool-call', name: 'agents__helper', id: 'a', text: '{"message":"hi"}' }),
      event(3, { kind: 'notice', name: 'agents__helper', id: 'a', text: 'Calling fs__read' }),
      event(4, { kind: 'notice', name: 'agents__helper', id: 'a', text: 'Thinking' }),
      event(5, {
        kind: 'notice',
        name: 'agents__helper',
        id: 'a',
        text: 'agents__helper ran as run r-1.',
        link: { name: 'r-1', uri: '/runs/r-1' },
      }),
      event(6, { kind: 'tool-result', name: 'agents__helper', id: 'a', ok: true, text: 'done' }),
    ]);
    expect(entries.map((entry) => entry.type)).toEqual(['note', 'tool']);
    expect(entries[1]).toMatchObject({
      progress: ['Calling fs__read', 'Thinking'],
      calledRunId: 'r-1',
      nested: [],
      result: 'done',
    });
  });

  it('leaves a call open until its result arrives', () => {
    const [call] = timelineOf([event(1, { kind: 'tool-call', name: 'echo', id: 'a' })]);
    expect(call).toMatchObject({ type: 'tool', result: null, ok: null });
  });

  it('orders events by seq and drops repeats, as a reconnect may deliver them twice', () => {
    const entries = timelineOf([
      event(2, { kind: 'notice', text: 'second' }),
      event(1, { kind: 'notice', text: 'first' }),
      event(2, { kind: 'notice', text: 'second' }),
    ]);
    expect(entries.map((entry) => (entry.type === 'note' ? entry.text : ''))).toEqual(['first', 'second']);
  });

  it('keeps each entry in the exchange it happened in', () => {
    const entries = timelineOf([
      event(1, { kind: 'exchange', name: 'plan', text: 'agent' }),
      event(2, { kind: 'output', exchange: 'plan', text: 'a' }),
      event(3, { kind: 'output', exchange: 'write', text: 'b' }),
    ]);
    expect(entries.map((entry) => [entry.type, entry.exchange])).toEqual([
      ['exchange', ''],
      ['output', 'plan'],
      ['output', 'write'],
    ]);
  });

  it("shows a server's question and its answer under the call, or as notes when no call is named", () => {
    const entries = timelineOf([
      event(1, { kind: 'tool-call', name: 'fs__ask', id: 'a', text: '{}' }),
      event(2, { kind: 'elicit', name: 'fs__ask', id: 'a', text: 'What is the code?' }),
      event(3, { kind: 'elicit-answer', name: 'fs__ask', id: 'a', text: 'accept', fields: ['code', 'note'] }),
      event(4, { kind: 'tool-result', name: 'fs__ask', id: 'a', ok: true, text: 'got it' }),
      event(5, { kind: 'elicit', text: 'Which one?' }),
      event(6, { kind: 'elicit-answer', text: 'decline', fields: [] }),
    ]);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      type: 'tool',
      result: 'got it',
      progress: ['Asked: What is the code?', 'Answered: accept (code, note)'],
    });
    expect(entries[1]).toMatchObject({ type: 'note', kind: 'elicit', text: 'Asked: Which one?' });
    expect(entries[2]).toMatchObject({ type: 'note', kind: 'elicit-answer', text: 'Answered: decline' });
  });

  it('draws a kind it does not know as a note rather than dropping it', () => {
    const [entry] = timelineOf([event(1, { kind: 'compaction', text: 'folded 12 messages' })]);
    expect(entry).toMatchObject({ type: 'note', kind: 'compaction', text: 'folded 12 messages' });
  });

  it('reads usage per turn', () => {
    const events = [
      event(1, {
        kind: 'usage',
        usage: { promptTokens: 10, completionTokens: 5, turn: { prompt: 10, completion: 5 } },
      }),
      event(2, { kind: 'usage', usage: { promptTokens: 30, completionTokens: 9 } }),
      event(3, { kind: 'done', ok: true }),
    ];
    expect(timelineOf(events)[0]).toMatchObject({ type: 'usage', usage: { turn: { prompt: 10, completion: 5 } } });
  });
});

describe('run shapes', () => {
  it('writes durations the way a person reads them', () => {
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(12_000)).toBe('12 s');
    expect(formatDuration(184_000)).toBe('3 min 4 s');
    expect(formatDuration(3_720_000)).toBe('1 h 2 min');
  });

  it('shortens an error to its first line', () => {
    expect(shortError('Provider said no.\nstack...')).toBe('Provider said no.');
    expect(shortError('x'.repeat(200), 10)).toBe(`${'x'.repeat(9)}…`);
  });

  it('reads only the statuses the filter offers from the address bar', () => {
    expect(statusOf('failed')).toBe('failed');
    expect(statusOf('nonsense')).toBeUndefined();
  });

  it('offers every status in the filter, each with its label, in the order a person thinks of them', () => {
    expect(RUN_STATUS_CHOICES).toEqual([
      { value: 'running', label: 'Running' },
      { value: 'waiting', label: 'Waiting for the app' },
      { value: 'completed', label: 'Completed' },
      { value: 'failed', label: 'Failed' },
      { value: 'cancelled', label: 'Cancelled' },
      { value: 'expired', label: 'Expired' },
    ]);
  });
});

describe('run input', () => {
  it("reads a run's input messages, and leaves out anything that is not one", () => {
    const messages = inputMessagesOf([
      { role: 'system', content: 'You are in task_server.' },
      { role: 'user', content: 'And this receipt?', images: 1 },
      { role: 'tool', content: 'blue', toolCallId: 'abc' },
      { role: 'assistant', content: 'not input' },
      'nonsense',
    ]);
    expect(messages).toEqual([
      { role: 'system', content: 'You are in task_server.', toolCallId: null, images: 0 },
      { role: 'user', content: 'And this receipt?', toolCallId: null, images: 1 },
      { role: 'tool', content: 'blue', toolCallId: 'abc', images: 0 },
    ]);
    expect(inputMessagesOf(null)).toEqual([]);
  });

  it("files a called run's events under its call, and keeps them out of the caller's own", () => {
    const via = [{ runId: 'child', callId: 'c1' }];
    const entries = timelineOf([
      { seq: 1, at: 1, kind: 'tool-call', text: '{}', name: 'agents__helper', id: 'c1', exchange: '', ok: null },
      { seq: 2, at: 2, kind: 'output', text: 'inner', name: '', exchange: '', ok: null, via },
      { seq: 3, at: 3, kind: 'done', text: '', name: '', exchange: '', ok: true, via },
      { seq: 4, at: 4, kind: 'tool-result', text: 'hi', name: 'agents__helper', id: 'c1', exchange: '', ok: true },
    ]);
    expect(entries).toHaveLength(1);
    const [call] = entries;
    expect(call?.type === 'tool' ? call.nested.map((event) => [event.kind, event.via]) : null).toEqual([
      ['output', []],
      ['done', []],
    ]);
    expect(call?.type === 'tool' ? timelineOf(call.nested).map((entry) => entry.type) : null).toEqual([
      'output',
      'done',
    ]);
  });
});
