import { serveStdio } from '@cubicecho/mcp-host/stdio';
import { fixtureServer } from './fixture-tools.ts';

// A command server for the tests: `node tests/fixtures/stdio-server.ts`. Its secret is FIXTURE_SECRET.

serveStdio(fixtureServer('stdio', () => process.env.FIXTURE_SECRET ?? '(unset)'));
