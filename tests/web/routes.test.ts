import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isApiPath } from '../../server/http/static.ts';
import { WORKERS_PATH } from '../../server/runner/protocol.ts';

/** Where the UI's routes are declared. Read as text, since importing it would load every page. */
const ROUTER = path.join(import.meta.dirname, '../../web/router.tsx');
/** A route's path, as the router declares it. */
const ROUTE_PATH = /\bpath: '([^']+)'/g;

describe("the UI's pages", () => {
  it('are at paths no endpoint of the router answers, so opening or reloading one shows it', async () => {
    const source = await readFile(ROUTER, 'utf-8');
    const pages = [...source.matchAll(ROUTE_PATH)].map(([, page]) => page ?? '');
    expect(pages).toContain('/workspaces');
    expect(pages.filter(isApiPath)).toEqual([]);
  });

  it('never stand in for a worker door', () => {
    expect(isApiPath(`${WORKERS_PATH}/channel`)).toBe(true);
  });
});
