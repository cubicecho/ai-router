import path from 'node:path';
import { checkPostgresVersion } from '@cubicecho/server-kit/testing';
import { vi } from 'vitest';

/** The check starts a PGlite inside its test, which takes most of Vitest's 5 s on a busy machine. */
const PGLITE_START_TIMEOUT_MS = 30_000;

vi.setConfig({ testTimeout: PGLITE_START_TIMEOUT_MS });

checkPostgresVersion({ root: path.resolve(import.meta.dirname, '../..') });
