import {
  ActivityOutcome,
  activityVariables,
  EVERY_METHOD,
  isActivityFiltered,
  methodChoiceOf,
  NO_ACTIVITY_FILTER,
} from '../../web/servers/activity-filter.ts';

describe("a server's activity filter", () => {
  it('asks for everything when nothing is filtered', () => {
    expect(activityVariables(NO_ACTIVITY_FILTER)).toEqual({ method: null, ok: null });
    expect(isActivityFiltered(NO_ACTIVITY_FILTER)).toBe(false);
  });

  it('asks for one method and one outcome', () => {
    const filter = { method: 'tools/call', outcome: ActivityOutcome.Failed } as const;
    expect(activityVariables(filter)).toEqual({ method: 'tools/call', ok: false });
    expect(activityVariables({ ...filter, outcome: ActivityOutcome.Worked }).ok).toBe(true);
    expect(isActivityFiltered(filter)).toBe(true);
    expect(isActivityFiltered({ ...NO_ACTIVITY_FILTER, outcome: ActivityOutcome.Worked })).toBe(true);
  });

  it("reads a select's value back as a method, or every method", () => {
    expect(methodChoiceOf('resources/read')).toBe('resources/read');
    expect(methodChoiceOf('tools/list')).toBe(EVERY_METHOD);
  });
});
