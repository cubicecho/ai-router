import { testOutcome } from '../../web/lib/test-outcome.ts';

describe('testOutcome', () => {
  it('says what a test that connected found', () => {
    expect(testOutcome('ollama', { ok: true, error: null }, 12, 'model')).toEqual({
      message: 'ollama connected — 12 models',
      tone: 'positive',
    });
    expect(testOutcome('fs', { ok: true, error: null }, 1, 'tool').message).toBe('fs connected — 1 tool');
  });

  it('says why a test did not connect', () => {
    expect(testOutcome('fs', { ok: false, error: 'ECONNREFUSED' }, 0, 'tool')).toEqual({
      message: 'fs did not connect: ECONNREFUSED',
      tone: 'negative',
    });
  });
});
