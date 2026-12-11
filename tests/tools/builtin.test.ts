import { BOTH_ERAS, type Client } from '@cubicecho/mcp-host/testing';
import { eq } from 'drizzle-orm';
import { RunOutcome } from '../../protocol/worker.ts';
import { listAgentsResult } from '../../server/agent-tools/tools.ts';
import { AgentTool } from '../../server/agent-tools/vocabulary.ts';
import { AGENTS_SERVER_NAME } from '../../server/consts.ts';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { ensureAgentsServer } from '../../server/servers/builtin.ts';
import { ServerKind } from '../../server/servers/vocabulary.ts';
import { namespaced } from '../../server/tools/namespace.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../helpers.ts';
import { helloWorker, seedWorkspace, startTestApp, type TestApp } from '../tasks/fixtures.ts';

/** The built-in server's tools, as a workspace's `/mcp` names them. */
const LIST_TOOL = namespaced(AGENTS_SERVER_NAME, AgentTool.List);
const RUN_TOOL = namespaced(AGENTS_SERVER_NAME, AgentTool.Run);

/**
 * Reads a result's first text block.
 *
 * @param result - A `tools/call` result.
 * @returns Its text.
 */
function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const [first] = 'content' in result ? result.content : [];
  return first?.type === 'text' ? first.text : '';
}

describe('the built-in agents server on a workspace’s /mcp/w/<workspace>', () => {
  let db: TestDb;
  let app: TestApp;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    app = await startTestApp(db);
    await ensureAgentsServer(db);
    const [builtin] = await db.select({ id: servers.id }).from(servers).where(eq(servers.kind, ServerKind.Builtin));
    const boss = await seedWorkspace(db, 'boss');
    await seedWorkspace(db, 'code');
    await db.insert(workspaceServers).values({ workspaceId: boss.workspaceId, serverId: builtin?.id ?? '' });
  });
  afterEach(() => app.close());

  describe.each(BOTH_ERAS)('%s era', (_era, connect) => {
    /**
     * Connects to a workspace's tools.
     *
     * @param slug - The workspace.
     * @returns The client.
     */
    const open = (slug: string): Promise<Client> =>
      connect({ fetch: (request) => fetch(request) }, { url: `${app.base}/mcp/w/${slug}` });

    it('lists its two tools, with instructions, only where it is switched on', async () => {
      const boss = await open('boss');
      const code = await open('code');
      const { tools } = await boss.listTools();
      const instructions = boss.getInstructions() ?? '';
      const { tools: codeTools } = await code.listTools();
      await boss.close();
      await code.close();
      expect(tools.map(({ name }) => name).sort()).toEqual([LIST_TOOL, RUN_TOOL]);
      expect(tools.find(({ name }) => name === RUN_TOOL)?.inputSchema.properties).toHaveProperty('task');
      expect(instructions).toContain(`## ${AGENTS_SERVER_NAME}`);
      expect(instructions).toContain('`run_agent` with `agent` and `message` starts a task');
      expect(codeTools).toEqual([]);
    });

    it('starts a task through agents__run_agent, and answers a check with the reply', async () => {
      const client = await open('boss');
      const listed = await client.callTool({ name: LIST_TOOL, arguments: {} });
      const names = (listed.structuredContent as { agents: { name: string }[] }).agents.map(({ name }) => name);
      expect(names).toEqual(['code/model-1']);

      const started = await client.callTool({
        name: RUN_TOOL,
        arguments: { agent: 'code/model-1', message: 'Fix it' },
      });
      expect(started.isError).toBeFalsy();
      const taskId = String((started.structuredContent as { task: { id: string } }).task.id);
      const worker = await helloWorker(app);
      const run = await vi.waitFor(async () => {
        const claimed = await worker.claim();
        if (claimed === undefined) {
          throw new Error('Nothing to claim yet.');
        }
        return claimed;
      });
      expect(run).toMatchObject({ taskId, mcpUrl: `${app.base}/mcp/w/code` });
      await worker.finish(run.runId, {
        outcome: RunOutcome.Idle,
        messages: [{ role: 'assistant', content: 'Fixed.' }],
      });
      const checked = await client.callTool({ name: RUN_TOOL, arguments: { task: taskId } });
      await client.close();
      expect(textOf(checked)).toBe('Fixed.');
    });

    it('refuses an agent of a workspace that starts agents, and arguments that don’t fit', async () => {
      const client = await open('boss');
      const refused = await client.callTool({ name: RUN_TOOL, arguments: { agent: 'boss/model-1', message: 'Go' } });
      const misfit = await client.callTool({ name: RUN_TOOL, arguments: { stop: 'yes' } });
      await client.close();
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('takes no work');
      expect(misfit.isError).toBe(true);
    });

    it('is left out, and its workspace runs agents again, while the server is turned off', async () => {
      await db.update(servers).set({ enabled: false }).where(eq(servers.kind, ServerKind.Builtin));
      const client = await open('boss');
      const { tools } = await client.listTools();
      await client.close();
      expect(tools).toEqual([]);
      const listed = await listAgentsResult(app.tasks);
      const names = (listed.structuredContent as { agents: { name: string }[] }).agents.map(({ name }) => name);
      expect(names).toEqual(['boss/model-1', 'code/model-1']);
    });
  });
});
