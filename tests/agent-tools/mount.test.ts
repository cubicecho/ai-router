import { BOTH_ERAS } from '@cubicecho/mcp-host/testing';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { AGENT_TOOLS_PATH } from '../../server/agent-tools/door.ts';
import { AgentTool, TASKS_EXTENSION_ID } from '../../server/agent-tools/vocabulary.ts';
import { closeTestDb, createTestDb, type TestDb } from '../helpers.ts';
import { startTestApp, type TestApp } from '../tasks/fixtures.ts';

let db: TestDb;
let app: TestApp;

beforeAll(async () => {
  db = await createTestDb();
  app = await startTestApp(db);
});
afterAll(async () => {
  await app.close();
  await closeTestDb(db);
});

describe.each(BOTH_ERAS)('root /mcp in the app, %s era', (era, connect) => {
  it('serves the agent tools on the exact path', async () => {
    const client = await connect({ fetch: (request) => fetch(request) }, { url: `${app.base}${AGENT_TOOLS_PATH}` });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([AgentTool.List, AgentTool.Run]);
    if (era === 'modern') {
      expect(client.getServerCapabilities()?.extensions).toHaveProperty([TASKS_EXTENSION_ID]);
    }
    await client.close();
  });
});

describe('root /mcp’s mount', () => {
  it('leaves the paths under it to other doors', async () => {
    const answer = await fetch(`${app.base}${AGENT_TOOLS_PATH}/w/home`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(answer.status).toBe(HttpStatus.NotFound);
  });
});
