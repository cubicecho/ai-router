import { createRequire } from 'node:module';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

const resolve = createRequire(import.meta.url).resolve;

export default defineConfig({
  resolve: {
    alias: [
      // graphql ships no exports map: Vite follows `module` to index.mjs while Node follows
      // `main` to index.js, and the two copies fail each other's instanceof checks.
      { find: /^graphql$/, replacement: resolve('graphql') },
      // The UI's own modules, as Vite resolves them, for the tests of its pure parts.
      { find: /^@\//, replacement: fileURLToPath(new URL('./web/', import.meta.url)) },
    ],
  },
  test: {
    globals: true,
    exclude: ['**/node_modules/**', '**/dist/**'],
    // A test that forgets its throwaway db fails loudly instead of writing to the developer's Postgres.
    env: { DATABASE_URL: '' },
    // Threads share one process, where a fork per file each loads its own copy of everything.
    pool: 'threads',
    // Each file boots its own PGlite and applies the migrations, which takes seconds while the others do the same.
    hookTimeout: 30_000,
    projects: [{ extends: true, test: { name: 'node', environment: 'node', include: ['tests/**/*.test.ts'] } }],
  },
});
