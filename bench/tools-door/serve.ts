// ai-router for the bench, over an in-memory PGlite with the real migrations, as the e2e tests run it:
// `node bench/tools-door/serve.ts [port]`. Nothing is kept; `setup.py` fills it each time.
import { createServer } from 'node:http';
import { createApp } from '../../server/app.ts';
import { createTaskRuntime } from '../../server/tasks/runtime.ts';
import { createTestBox, createTestDb } from '../../tests/helpers.ts';

/** The port when none is given, the one the README's commands use. */
const DEFAULT_PORT = 3091;

const port = Number(process.argv[2] ?? DEFAULT_PORT);
const db = await createTestDb();
const tasks = createTaskRuntime({ db });
const server = createServer(createApp({ db, box: createTestBox(), isProduction: true, tasks }));
server.listen(port, '127.0.0.1', () => console.log(`[bench] ai-router on http://127.0.0.1:${port}`));
