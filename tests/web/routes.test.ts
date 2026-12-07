import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isServerPath } from '../../server/app.ts';

/** Where the UI's routes are declared. Read as text, since importing them would load every page. */
const ROUTE_FILES = [
  'router.tsx',
  'routes/agent-router/routes.tsx',
  'routes/llm-router/routes.tsx',
  'routes/mcp-router/routes.tsx',
];
/** A route's path, as a route file declares it. */
const ROUTE_PATH = /\bpath: '([^']+)'/g;

describe("the UI's pages", () => {
  it('are at paths the server never answers itself, so opening or reloading one shows it', async () => {
    const sources = await Promise.all(
      ROUTE_FILES.map((file) => readFile(path.join(import.meta.dirname, '../../web', file), 'utf-8')),
    );
    const pages = sources.flatMap((source) => [...source.matchAll(ROUTE_PATH)].map(([, page]) => page ?? ''));
    expect(pages).toContain('/agent-router');
    expect(pages.filter(isServerPath)).toEqual([]);
  });

  it('leave the server its own paths', () => {
    expect(isServerPath('/api/llm-router/graphql')).toBe(true);
    expect(isServerPath('/auth/callback')).toBe(true);
    expect(isServerPath('/healthz')).toBe(true);
    expect(isServerPath('/apis')).toBe(false);
  });
});
