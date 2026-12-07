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
      { find: /^@\//, replacement: fileURLToPath(new URL('./web/', import.meta.url)) },
    ],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    pool: 'threads',
  },
});
