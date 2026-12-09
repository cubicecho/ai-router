import type { StoredRunEvent } from '../../web/runs/timeline.ts';
import { StoryItemType, storyOf } from '../../web/tasks/conversation.ts';
import { joinHistory, mergeIntoNewest, runNumber, runsNotRead } from '../../web/tasks/history.ts';

// The task page's pages of history: joined oldest first, live events added to the newest.

/**
 * A stored or live event.
 *
 * @param runId - Its run.
 * @param seq - Its place in the run.
 * @returns The event.
 */
function event(runId: string, seq: number): StoredRunEvent {
  return { runId, seq, kind: 'output', data: { text: `${seq}` }, createdAt: '2026-01-01T00:00:00Z' };
}

/**
 * A run of a page.
 *
 * @param id - Its id.
 * @param handedSeq - The last message it was handed.
 * @param timeline - Its events as read.
 * @returns The run.
 */
function run(id: string, handedSeq: number, timeline: StoredRunEvent[] = []) {
  return { id, handedSeq, timeline };
}

/**
 * A message of a page.
 *
 * @param seq - Its place.
 * @param runId - The run that stored it, or null for a prompt.
 * @returns The message.
 */
function message(seq: number, runId: string | null) {
  return { id: `m${seq}`, seq, runId, role: runId === null ? 'user' : 'assistant', content: {}, createdAt: '' };
}

// Newest first, as the infinite query holds them: r3 and r4, then r1 and r2.
const pages = [
  {
    runs: [run('r3', 5), run('r4', 7, [event('r4', 1)])],
    messages: [message(5, null), message(6, 'r3'), message(7, null), message(8, 'r4'), message(9, null)],
  },
  {
    runs: [run('r1', 1), run('r2', 3)],
    messages: [message(1, null), message(2, 'r1'), message(3, null), message(4, 'r2')],
  },
];

describe("the task page's history", () => {
  it('joins the pages oldest first, each run and message once', () => {
    const joined = joinHistory([...pages, pages[1] ?? { runs: [], messages: [] }]);
    expect(joined.runs.map((each) => each.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(joined.messages.map((each) => each.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('places each prompt of the joined pages before the run handed it, and the queued reply last', () => {
    const { runs, messages } = joinHistory(pages);
    const story = storyOf(messages, runs);
    expect(story.map((item) => item.key)).toEqual([
      'message:m1',
      'run:r1',
      'message:m3',
      'run:r2',
      'message:m5',
      'run:r3',
      'message:m7',
      'run:r4',
      'message:m9',
    ]);
    const last = story.at(-2);
    expect(last?.type === StoryItemType.Run ? last.added.map((added) => added.seq) : null).toEqual([8]);
  });

  it('adds live events to the newest page’s runs, past what was read', () => {
    const live = new Map([
      ['r4', [event('r4', 3), event('r4', 1), event('r4', 2)]],
      ['r1', [event('r1', 9)]],
    ]);
    const merged = mergeIntoNewest(pages, live);
    expect(merged[0]?.runs[1]?.timeline.map((each) => each.seq)).toEqual([1, 2, 3]);
    expect(merged[0]?.runs[0]).toBe(pages[0]?.runs[0]);
    expect(merged[1]).toBe(pages[1]);
    expect(mergeIntoNewest([], live)).toEqual([]);
  });

  it('tells which runs live events came from that the newest page lacks', () => {
    expect(runsNotRead(pages[0]?.runs ?? [], ['r4', 'r5', 'r5', 'r1'])).toEqual(['r5', 'r1']);
    expect(runsNotRead([], ['r1'])).toEqual(['r1']);
  });

  it('numbers runs among all the task’s, when only the newest are read', () => {
    expect([0, 1, 2].map((index) => runNumber(index, 3, 25))).toEqual([23, 24, 25]);
    expect(runNumber(0, 2, 2)).toBe(1);
    expect(runNumber(1, 2, 0)).toBe(2);
  });
});
