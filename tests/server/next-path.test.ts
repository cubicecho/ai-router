import { describe, expect, it } from 'vitest';
import { safeNext } from '../../server/auth.ts';
import { nextPath } from '../../web/lib/next-path.ts';

/** Paths that would leave this origin, as a browser reads them. */
const OFF_ORIGIN = [
  '//evil.test/x',
  '/\\evil.test/x',
  '\\/evil.test/x',
  '/\t/evil.test/x',
  '/%5Cevil.test/x',
  '/%5cevil.test/x',
  '/%2F/evil.test/x',
  'https://evil.test/x',
  'evil.test',
  '',
  '/%E0%A4%A',
];

/** Paths on this origin. */
const ON_ORIGIN = ['/', '/agent-router/runs', '/llm-router/pools?tab=usage#top', '/a%20b'];

describe('safeNext', () => {
  it.each(OFF_ORIGIN)('sends %j home', (next) => {
    expect(safeNext(next)).toBe('/');
  });

  it.each(ON_ORIGIN)('keeps %j', (next) => {
    expect(safeNext(next)).toBe(next);
  });

  it('sends anything but a string home', () => {
    expect(safeNext(['/a', '/b'])).toBe('/');
  });
});

describe("the UI's nextPath", () => {
  it.each(OFF_ORIGIN)('drops %j, as the server does', (next) => {
    expect(nextPath(next)).toBeUndefined();
  });

  it.each(ON_ORIGIN)('keeps %j, as the server does', (next) => {
    expect(nextPath(next)).toBe(next);
  });
});
