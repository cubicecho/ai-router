import { TOOLS_DEFAULTS } from '../../server/defaults.ts';
import { ActivityMethod, ActivityVia } from '../../server/servers/vocabulary.ts';
import { type ActivityCall, type ActivityRecord, createActivityLog } from '../../server/tools/activity-log.ts';

const SERVER = 'server-1';
const AT = '2026-12-10T12:00:00.000Z';
/** Small enough to overflow in a test. */
const ENTRIES = 3;
const VALUE_CHARS = 40;

const CALL: ActivityCall = {
  via: ActivityVia.Workspace,
  workspace: 'alpha',
  method: ActivityMethod.ToolsCall,
  target: 'echo',
  params: { name: 'echo', arguments: { text: 'hi' } },
};

/**
 * One finished call to record.
 *
 * @param overrides - What differs from a working echo.
 * @returns The record.
 */
function recordOf(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return { ...CALL, at: AT, ok: true, durationMs: 1, result: { content: [] }, error: null, ...overrides };
}

describe("a server's activity log", () => {
  const log = () =>
    createActivityLog({ activityEntries: ENTRIES, activityValueChars: VALUE_CHARS }, () => new Date(AT));

  it('keeps the newest entries, newest first, and drops the oldest past its cap', () => {
    const activity = log();
    for (const target of ['a', 'b', 'c', 'd']) {
      activity.record(SERVER, recordOf({ target }));
    }
    const kept = activity.list(SERVER);
    expect(kept.map(({ target }) => target)).toEqual(['d', 'c', 'b']);
    expect(kept[0]?.id).toBeGreaterThan(kept[1]?.id ?? 0);
    expect(activity.list('another server')).toEqual([]);
  });

  it('caps every value and copies it, so a later change to the caller’s object is not seen', () => {
    const activity = log();
    const params = { text: 'short' };
    activity.record(
      SERVER,
      recordOf({ params, result: { text: 'x'.repeat(VALUE_CHARS) }, error: 'e'.repeat(VALUE_CHARS + 1) }),
    );
    params.text = 'changed';
    const [entry] = activity.list(SERVER);
    expect(entry?.params).toEqual({ text: 'short' });
    expect(entry?.result).toEqual(expect.stringContaining('[truncated,'));
    expect(String(entry?.result).startsWith('{"text":"xxx')).toBe(true);
    expect(entry?.error).toBe(`${'e'.repeat(VALUE_CHARS)}… [truncated, ${VALUE_CHARS + 1} chars]`);
  });

  it('filters by method and outcome, and limits the count', () => {
    const activity = log();
    activity.record(SERVER, recordOf({ target: 'one' }));
    activity.record(SERVER, recordOf({ target: 'two', ok: false, error: 'no' }));
    activity.record(SERVER, recordOf({ target: 'notes', method: ActivityMethod.ResourcesRead }));
    expect(activity.list(SERVER, { method: ActivityMethod.ToolsCall }).map(({ target }) => target)).toEqual([
      'two',
      'one',
    ]);
    expect(activity.list(SERVER, { ok: false }).map(({ target }) => target)).toEqual(['two']);
    expect(activity.list(SERVER, { limit: 1 }).map(({ target }) => target)).toEqual(['notes']);
  });

  it('forgets a server’s entries on clear, answering how many there were', () => {
    const activity = log();
    activity.record(SERVER, recordOf());
    activity.record(SERVER, recordOf());
    expect(activity.clear(SERVER)).toBe(2);
    expect(activity.list(SERVER)).toEqual([]);
    expect(activity.clear(SERVER)).toBe(0);
  });

  it('tracks a call: a result, a tool’s own error, and a throw, which it throws on', async () => {
    const activity = createActivityLog(TOOLS_DEFAULTS, () => new Date(AT));
    await activity.track(SERVER, CALL, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    await activity.track(SERVER, CALL, async () => ({ content: [{ type: 'text', text: 'bad' }], isError: true }));
    await expect(
      activity.track(SERVER, { ...CALL, method: ActivityMethod.ResourcesRead }, () =>
        Promise.reject(new Error('gone')),
      ),
    ).rejects.toThrow('gone');
    const [thrown, toolError, worked] = activity.list(SERVER);
    expect(worked).toMatchObject({ ok: true, error: null, at: AT, via: ActivityVia.Workspace, workspace: 'alpha' });
    expect(toolError).toMatchObject({ ok: false, error: 'bad', result: { isError: true } });
    expect(thrown).toMatchObject({ ok: false, error: 'gone', result: null, method: ActivityMethod.ResourcesRead });
    expect(worked?.durationMs).toEqual(expect.any(Number));
  });
});
