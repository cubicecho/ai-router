import path from 'node:path';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ActivityMethod, ActivityVia } from '../../server/servers/vocabulary.ts';
import { createWorkspaceTools, type WorkspaceTools } from '../../server/tools/workspace-tools.ts';
import { NOTES_URI } from '../fixtures/fixture-tools.ts';
import { closeTestDb, createTestBox, createTestDb, type TestDb } from '../helpers.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
const SECRET = 'sealed-fixture-secret';
/** Small enough to overflow in a test. */
const ENTRIES = 4;
const VALUE_CHARS = 200;

describe("the calls a workspace's door sends a server, in its activity", () => {
  const box = createTestBox();
  let db: TestDb;
  let tools: WorkspaceTools;
  let workspaceId: string;
  let localId: string;
  const signal = new AbortController().signal;

  beforeAll(async () => {
    db = await createTestDb();
    const [workspace] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [local] = await db
      .insert(servers)
      .values({
        name: 'local',
        kind: 'command',
        command: process.execPath,
        args: [STDIO_FIXTURE],
        envSealed: { FIXTURE_SECRET: box.seal(SECRET) },
      })
      .returning();
    if (workspace === undefined || local === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    workspaceId = workspace.id;
    localId = local.id;
    await db.insert(workspaceServers).values({ workspaceId, serverId: local.id });
    tools = createWorkspaceTools({ db, box }, { activityEntries: ENTRIES, activityValueChars: VALUE_CHARS });
  });

  beforeEach(() => {
    tools.activity.clear(localId);
  });

  afterAll(async () => {
    await tools.close();
    await closeTestDb(db);
  });

  it('records a tool call, a read, a get and a completion, by the names the server knows', async () => {
    const offer = await tools.open(workspaceId);
    await offer.callTool('local__echo', { text: 'hi' }, signal);
    await offer.readResource(`local__${NOTES_URI}`, signal);
    await offer.getPrompt('local__greet', { name: 'Ada' }, signal);
    await offer.complete(
      { ref: { type: 'ref/prompt', name: 'local__greet' }, argument: { name: 'name', value: 'A' } },
      signal,
    );
    const [complete, get, read, call] = tools.activity.list(localId);
    expect(call).toMatchObject({
      via: ActivityVia.Workspace,
      workspace: 'alpha',
      method: ActivityMethod.ToolsCall,
      target: 'echo',
      ok: true,
      params: { name: 'echo', arguments: { text: 'hi' } },
      result: { content: [{ type: 'text', text: 'stdio: hi' }] },
      error: null,
    });
    expect(read).toMatchObject({ method: ActivityMethod.ResourcesRead, target: NOTES_URI, ok: true });
    expect(get).toMatchObject({
      method: ActivityMethod.PromptsGet,
      target: 'greet',
      params: { arguments: { name: 'Ada' } },
    });
    expect(complete).toMatchObject({
      method: ActivityMethod.CompletionComplete,
      target: 'greet',
      params: { ref: { type: 'ref/prompt', name: 'greet' } },
    });
  });

  it("records a failure: a tool the server doesn't have, and a resource it can't read", async () => {
    const offer = await tools.open(workspaceId);
    await offer.callTool('local__missing', {}, signal);
    await expect(offer.readResource('local__file:///nowhere', signal)).rejects.toThrow();
    const [read, call] = tools.activity.list(localId, { ok: false });
    expect(call).toMatchObject({ method: ActivityMethod.ToolsCall, target: 'missing', ok: false });
    expect(call?.error).toEqual(expect.any(String));
    expect(read).toMatchObject({ method: ActivityMethod.ResourcesRead, ok: false, result: null });
  });

  it('records nothing for a name no server of the workspace is in front of', async () => {
    const offer = await tools.open(workspaceId);
    await offer.callTool('other__echo', { text: 'hi' }, signal);
    expect(tools.activity.list(localId)).toEqual([]);
  });

  it('keeps only the newest entries, each value capped', async () => {
    const offer = await tools.open(workspaceId);
    for (const text of ['1', '2', '3', '4', 'y'.repeat(VALUE_CHARS)]) {
      await offer.callTool('local__echo', { text }, signal);
    }
    const kept = tools.activity.list(localId);
    expect(kept).toHaveLength(ENTRIES);
    expect(kept[ENTRIES - 1]?.params).toEqual({ name: 'echo', arguments: { text: '2' } });
    expect(kept[0]?.params).toEqual(expect.stringContaining('[truncated,'));
  });

  it("never holds the server's sealed env", async () => {
    const offer = await tools.open(workspaceId);
    await offer.callTool('local__echo', { text: 'hi' }, signal);
    await offer.readResource(`local__${NOTES_URI}`, signal);
    const kept = JSON.stringify(tools.activity.list(localId));
    expect(kept).not.toContain(SECRET);
  });
});
