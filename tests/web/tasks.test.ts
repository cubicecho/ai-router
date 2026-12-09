import {
  type ConversationMessage,
  lastQuestion,
  messageText,
  StoryItemType,
  settleSteers,
  storyOf,
} from '../../web/tasks/conversation.ts';
import { actionsFor, isSteering, sortTasks, TaskAction, upsertTask } from '../../web/tasks/status.ts';

/**
 * A stored message.
 *
 * @param seq - Its place.
 * @param role - Who said it.
 * @param text - What it says.
 * @param createdAt - When it was stored.
 * @returns The message.
 */
function message(seq: number, role: string, text: string, createdAt: string): ConversationMessage {
  return { id: `m${seq}`, seq, role, content: { content: text }, createdAt };
}

describe('the task list', () => {
  it('puts running and queued first, then waiting on a person, then the rest, newest first in each', () => {
    const tasks = [
      { id: 'done', status: 'done', updatedAt: '2026-01-01T00:00:09Z' },
      { id: 'idle', status: 'idle', updatedAt: '2026-01-01T00:00:05Z' },
      { id: 'queued', status: 'queued', updatedAt: '2026-01-01T00:00:01Z' },
      { id: 'needs', status: 'needs_you', updatedAt: '2026-01-01T00:00:06Z' },
      { id: 'running', status: 'running', updatedAt: '2026-01-01T00:00:02Z' },
      { id: 'failed', status: 'failed', updatedAt: '2026-01-01T00:00:01Z' },
    ];
    expect(sortTasks(tasks).map((task) => task.id)).toEqual(['running', 'queued', 'needs', 'idle', 'done', 'failed']);
  });

  it('puts a changed task in place, and takes it out once done while done is hidden', () => {
    const list = [
      { id: 'a', status: 'running' },
      { id: 'b', status: 'idle' },
    ];
    expect(upsertTask(list, { id: 'b', status: 'running' }, true)).toEqual([
      { id: 'b', status: 'running' },
      { id: 'a', status: 'running' },
    ]);
    expect(upsertTask(list, { id: 'a', status: 'done' }, true)).toEqual([{ id: 'b', status: 'idle' }]);
    expect(upsertTask(list, { id: 'a', status: 'done' }, false)).toHaveLength(2);
    expect(upsertTask(list, { id: 'c', status: 'queued' }, true).map((task) => task.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('what a task offers', () => {
  it('maps each status to its actions', () => {
    expect(actionsFor('queued')).toEqual([TaskAction.Stop]);
    expect(actionsFor('running')).toEqual([TaskAction.Stop]);
    expect(actionsFor('idle')).toEqual([TaskAction.Done]);
    expect(actionsFor('needs_you')).toEqual([TaskAction.Done]);
    expect(actionsFor('failed')).toEqual([TaskAction.Retry]);
    expect(actionsFor('cancelled')).toEqual([TaskAction.Retry]);
    expect(actionsFor('done')).toEqual([]);
  });

  it('steers only a running task', () => {
    expect(isSteering('running')).toBe(true);
    expect(isSteering('idle')).toBe(false);
  });
});

describe('the story of a task', () => {
  const run1 = { id: 'r1', startedAt: '2026-01-01T00:00:01Z', endedAt: '2026-01-01T00:00:10Z' };
  const run2 = { id: 'r2', startedAt: '2026-01-01T00:00:21Z', endedAt: null };

  it('draws the messages no run added between the runs, and gives each run what its finish stored', () => {
    const messages = [
      message(1, 'user', 'go', '2026-01-01T00:00:00Z'),
      message(2, 'user', 'steer', '2026-01-01T00:00:09.500Z'),
      message(3, 'assistant', 'done it', '2026-01-01T00:00:09.500Z'),
      message(4, 'user', 'more', '2026-01-01T00:00:20Z'),
    ];
    const story = storyOf(messages, [run2, run1]);
    expect(story.map((item) => item.key)).toEqual(['message:m1', 'run:r1', 'message:m4', 'run:r2']);
    const first = story[1];
    expect(first?.type === StoryItemType.Run ? first.added.map((added) => added.seq) : null).toEqual([2, 3]);
  });

  it('puts a message before a run stamped the same moment', () => {
    const story = storyOf([message(1, 'user', 'go', run1.startedAt)], [{ ...run1, endedAt: null }]);
    expect(story.map((item) => item.type)).toEqual([StoryItemType.Message, StoryItemType.Run]);
  });

  it('reads a message text from a string or from parts', () => {
    expect(messageText({ content: 'hi' })).toBe('hi');
    expect(messageText({ content: [{ type: 'text', text: 'a' }, { type: 'image_url' }, { text: 'b' }] })).toBe('a\nb');
    expect(messageText({ content: null, tool_calls: [] })).toBe('');
  });

  it('finds the question of a task waiting on a person', () => {
    const messages = [
      message(1, 'user', 'go', '2026-01-01T00:00:00Z'),
      message(2, 'assistant', 'Which one?', '2026-01-01T00:00:01Z'),
      message(3, 'assistant', '', '2026-01-01T00:00:02Z'),
    ];
    expect(lastQuestion(messages)).toBe('Which one?');
    expect(lastQuestion([])).toBeNull();
  });

  it('settles a steer when the run takes it, by its text or else the oldest', () => {
    const pending = [
      { key: 1, text: 'first' },
      { key: 2, text: 'second ' },
    ];
    expect(settleSteers(pending, ['second'])).toEqual([{ key: 1, text: 'first' }]);
    expect(settleSteers(pending, ['trimmed by the harness'])).toEqual([{ key: 2, text: 'second ' }]);
    expect(settleSteers(pending, [])).toEqual(pending);
  });
});
