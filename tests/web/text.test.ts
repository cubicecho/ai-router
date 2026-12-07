import { describe, expect, it } from 'vitest';
import { sentenceOf, shownText } from '../../web/lib/text.ts';

describe('sentenceOf', () => {
  it('capitalises the first letter only', () => {
    expect(sentenceOf('turn 2')).toBe('Turn 2');
  });

  it('leaves an empty text empty', () => {
    expect(sentenceOf('')).toBe('');
  });
});

describe('shownText', () => {
  it.each(['', null, undefined])('reads %j as none', (text) => {
    expect(shownText(text)).toBeUndefined();
  });

  it('keeps a text that has words', () => {
    expect(shownText('Fast models')).toBe('Fast models');
  });
});
