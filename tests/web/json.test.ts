import { describe, expect, it } from 'vitest';
import { recordOf, stringRecordOf, stringsOf } from '../../web/lib/json.ts';

describe('recordOf', () => {
  it.each([null, 'text', 3, ['a']])('reads %j as an empty object', (value) => {
    expect(recordOf(value)).toEqual({});
  });

  it('keeps a plain object as it is', () => {
    const value = { a: 1 };

    expect(recordOf(value)).toBe(value);
  });
});

describe('stringsOf', () => {
  it('keeps only the strings of a list', () => {
    expect(stringsOf(['a', 1, null, 'b'])).toEqual(['a', 'b']);
  });

  it('reads anything but a list as none', () => {
    expect(stringsOf({ 0: 'a' })).toEqual([]);
  });
});

describe('stringRecordOf', () => {
  it('keeps only the string values', () => {
    expect(stringRecordOf({ A: 'one', B: 2, C: null })).toEqual({ A: 'one' });
  });

  it('reads anything but an object as none', () => {
    expect(stringRecordOf(['a'])).toEqual({});
  });
});
