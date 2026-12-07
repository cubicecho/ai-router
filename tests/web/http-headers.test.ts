import { describe, expect, it } from 'vitest';
import { headersError } from '../../web/lib/http-headers.ts';

describe('headersError', () => {
  it('skips a blank row and refuses a repeated or broken one', () => {
    expect(headersError([{ key: '', value: '' }])).toBeUndefined();
    expect(
      headersError([
        { key: 'Authorization', value: 'a' },
        { key: 'authorization', value: 'b' },
      ]),
    ).toBe('Header 1: That header is listed twice.');
    expect(headersError([{ key: 'X-A', value: 'a\nb' }])).toBe('Header 1: A header value cannot hold a line break.');
  });

  it('needs a name for a value', () => {
    expect(
      headersError([
        { key: 'X-A', value: '1' },
        { key: ' ', value: '2' },
      ]),
    ).toBe('Header 2: Name the header.');
  });
});
