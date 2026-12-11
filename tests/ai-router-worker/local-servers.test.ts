import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServerConfig } from '@cubicecho/agent-mcp-pool';
import { readLocalServers, type WorkerConfig, WorkerConfigError } from '../../ai-router-worker/config.ts';
import { claudeArgs } from '../../ai-router-worker/harness/claude.ts';
import { workspaceToolName } from '../../ai-router-worker/harness/claude-transcript.ts';
import { joinTools } from '../../ai-router-worker/harness/local-tools.ts';
import { taskConfig } from '../../ai-router-worker/harness/opencode-messages.ts';
import { globalConfig } from '../../ai-router-worker/harness/opencode-server.ts';
import type { LoopTool, ToolSet } from '../../ai-router-worker/harness/workspace-tools.ts';
import { type RunningWorker, startWorker } from '../../ai-router-worker/worker.ts';
import { type Assignment, ChannelMessageType, Harness, RunOutcome } from '../../protocol/worker.ts';
import { type FakeApp, startFakeApp, streamAnswer } from './fake-app.ts';

// The worker's own MCP servers: read from WORKER_SERVERS, offered to agent-core runs beside the workspace's tools,
// handed to claude and opencode in their own MCP config, and named, never described, in the hello.

/** How long a run's child may take to start its local server and answer. */
const RUN_TIMEOUT_MS = 15_000;
/** The stdio fixture: `echo` and `secret` tools, its secret read from FIXTURE_SECRET. */
const STDIO_FIXTURE = fileURLToPath(new URL('../fixtures/stdio-server.ts', import.meta.url));

const SETTINGS = {
  reconnectMinMs: 50,
  reconnectMaxMs: 200,
  eventFlushMs: 10,
  sendRetryMs: 10,
  killGraceMs: 500,
  stopDeadlineMs: 5_000,
};

/** The fixture as a local server named `files`. */
const FILES: McpServerConfig = {
  id: 'files',
  slug: 'files',
  label: 'files',
  enabled: true,
  transport: 'stdio',
  command: process.execPath,
  args: [STDIO_FIXTURE],
  env: { FIXTURE_SECRET: 'local-secret' },
};

/** An HTTP local server. */
const SEARCH: McpServerConfig = {
  id: 'search',
  slug: 'search',
  label: 'search',
  enabled: true,
  transport: 'http',
  url: 'http://127.0.0.1:9/mcp',
  headers: { authorization: 'Bearer token' },
};

/** A path under the worker's root, as a servers file writes it. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: the servers file's own placeholder, not a template.
const ROOT_IN_REPO = '${WORKER_ROOT}/repo';
/** A variable the worker does not fill in. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: the servers file's own placeholder, not a template.
const HOME_VARIABLE = '${HOME}';

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'local-servers-'));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/**
 * Writes a WORKER_SERVERS file.
 *
 * @param content - Its JSON, or text.
 * @returns Its path.
 */
function serversFile(content: unknown): string {
  const path = join(folder, 'servers.json');
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

describe('reading WORKER_SERVERS', () => {
  it('reads none when it is unset', () => {
    expect(readLocalServers(undefined, '/work')).toEqual([]);
    expect(readLocalServers(' ', '/work')).toEqual([]);
  });

  it('reads the mcpServers shape, fills in WORKER_ROOT and no other variable, and leaves disabled servers out', () => {
    const path = serversFile({
      mcpServers: {
        git: { command: 'git-mcp', args: ['--repo', ROOT_IN_REPO], env: { TOKEN: HOME_VARIABLE } },
        search: { url: 'http://search.lan/mcp', headers: { authorization: 'Bearer x' } },
        off: { command: 'off-mcp', disabled: true },
      },
    });
    const rows = readLocalServers(path, '/work');
    expect(rows.map((row) => row.id)).toEqual(['git', 'search']);
    expect(rows[0]).toMatchObject({
      transport: 'stdio',
      args: ['--repo', '/work/repo'],
      env: { TOKEN: HOME_VARIABLE },
    });
    expect(rows[1]).toMatchObject({ transport: 'http', url: 'http://search.lan/mcp' });
  });

  it('refuses a file it cannot read or parse', () => {
    expect(() => readLocalServers(join(folder, 'missing.json'), '/work')).toThrow(WorkerConfigError);
    expect(() => readLocalServers(serversFile('{ not json'), '/work')).toThrow(WorkerConfigError);
  });

  it("refuses a server named as the workspace's own server is in claude or opencode", () => {
    const path = serversFile({ mcpServers: { workspace: { command: 'x' }, 'ai-router': { command: 'y' } } });
    expect(() => readLocalServers(path, '/work')).toThrow(/workspace: .*ai-router: /);
  });

  it('refuses a server that cannot be run as written', () => {
    expect(() => readLocalServers(serversFile({ mcpServers: { bad: { command: '' } } }), '/work')).toThrow(
      WorkerConfigError,
    );
  });
});

/**
 * A tool set with fixed tools, answering each call with its own name.
 *
 * @param who - Put before each answer.
 * @param names - The tools.
 * @returns The set, and the calls it took.
 */
function fixedTools(who: string, names: string[]): ToolSet & { closed: boolean } {
  const tools: LoopTool[] = names.map((name) => ({ type: 'function', function: { name, parameters: {} } }));
  const set = {
    tools,
    closed: false,
    call: async (name: string) => `${who}: ${name}`,
    close: async () => {
      set.closed = true;
    },
  };
  return set;
}

describe('joining the workspace tools and the local ones', () => {
  it("keeps the workspace's tool when a local one has its name, and routes each call to its owner", async () => {
    const workspace = fixedTools('workspace', ['files__read', 'web__fetch']);
    const local = fixedTools('local', ['files__read', 'files__write']);
    const joined = joinTools(workspace, local);

    expect(joined.tools.map((tool) => (tool.type === 'function' ? tool.function.name : ''))).toEqual([
      'files__read',
      'web__fetch',
      'files__write',
    ]);
    await expect(joined.call('files__read', {}, undefined)).resolves.toBe('workspace: files__read');
    await expect(joined.call('files__write', {}, undefined)).resolves.toBe('local: files__write');
    await joined.close();
    expect([workspace.closed, local.closed]).toEqual([true, true]);
  });
});

describe('the local servers in the harnesses’ own MCP config', () => {
  const assignment: Assignment = {
    runId: 'run-1',
    taskId: 'task-1',
    workspace: 'work',
    harness: Harness.Claude,
    model: 'sonnet',
    systemPrompt: null,
    messages: [],
    modelsUrl: 'http://app/v1',
    mcpUrl: 'http://app/mcp/w/work',
    harnessSession: null,
  };

  it("puts them in claude's --mcp-config beside the workspace's door, and allows their tools", () => {
    const args = claudeArgs(assignment, [], {
      permissionMode: 'acceptEdits',
      hookTimeoutSeconds: 10,
      localServers: [FILES, SEARCH],
    });
    const config = JSON.parse(args[args.indexOf('--mcp-config') + 1] ?? '{}');
    expect(config.mcpServers).toEqual({
      'ai-router': { type: 'http', url: assignment.mcpUrl },
      files: { type: 'stdio', command: process.execPath, args: [STDIO_FIXTURE], env: FILES.env },
      search: { type: 'http', url: SEARCH.url, headers: { authorization: 'Bearer token' } },
    });
    const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--settings'));
    expect(allowed).toEqual(['mcp__ai-router', 'mcp__files', 'mcp__search']);
  });

  it("names a local server's tool in claude's transcript as agent-core does", () => {
    expect(workspaceToolName('mcp__ai-router__web__fetch')).toBe('web__fetch');
    expect(workspaceToolName('mcp__files__read')).toBe('files__read');
    expect(workspaceToolName('Bash')).toBe('Bash');
  });

  it("puts them in a task's opencode.jsonc and allows their tools in the server's config", () => {
    expect(taskConfig(assignment, [FILES, SEARCH])).toMatchObject({
      mcp: {
        servers: {
          workspace: { type: 'remote', url: assignment.mcpUrl, codemode: false },
          files: { type: 'local', command: [process.execPath, STDIO_FIXTURE], environment: FILES.env, codemode: false },
          search: { type: 'remote', url: SEARCH.url, headers: { authorization: 'Bearer token' }, codemode: false },
        },
      },
    });
    expect(globalConfig(['files'])).toMatchObject({
      permissions: expect.arrayContaining([
        { action: 'workspace_*', resource: '*', effect: 'allow' },
        { action: 'files_*', resource: '*', effect: 'allow' },
      ]),
    });
  });
});

/**
 * Streams one tool call as an OpenAI-compatible chat completion.
 *
 * @param response - The response to write.
 * @param name - The tool.
 * @param args - Its arguments.
 */
function streamToolCall(response: ServerResponse, name: string, args: object): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const delta = {
    role: 'assistant',
    tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  };
  const chunk = (body: object, finishReason: string | null): string =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'fake',
      choices: [{ index: 0, delta: body, finish_reason: finishReason }],
    })}\n\n`;
  response.write(chunk(delta, null));
  response.write(chunk({}, 'tool_calls'));
  response.end('data: [DONE]\n\n');
}

describe('a worker with a local server', () => {
  let app: FakeApp;
  let worker: RunningWorker | undefined;

  beforeEach(async () => {
    app = await startFakeApp();
  });

  afterEach(async () => {
    await worker?.stop();
    worker = undefined;
    await app.close();
  });

  it('names it in its hello and offers its tools to an agent-core run, its env given to the server', async () => {
    app.model = (request, response) => {
      const isFirst = app.modelCalls.length === 1;
      if (isFirst) {
        streamToolCall(response, 'files__secret', {});
        return;
      }
      streamAnswer(response, `The secret is ${String(request.messages.at(-1)?.content)}`);
    };
    const { runId } = app.queue();
    const config: WorkerConfig = {
      appUrl: app.url,
      name: 'test-worker',
      machine: 'test-machine',
      workspaces: null,
      maxRuns: 1,
      root: process.cwd(),
      harnesses: [{ name: Harness.AgentCore, models: [] }],
      claude: null,
      opencode: null,
      localServers: [FILES],
      version: '0.0.0-test',
    };
    worker = startWorker(config, { settings: SETTINGS });
    await vi.waitFor(() => expect(app.hellos).toHaveLength(1));
    expect(app.hellos[0]?.localServers).toEqual(['files']);
    expect(JSON.stringify(app.hellos[0])).not.toContain('local-secret');

    app.push({ type: ChannelMessageType.Wake });
    const finish = await vi.waitFor(
      () => {
        const done = app.finishes.get(runId);
        expect(done).toBeDefined();
        return done;
      },
      { timeout: RUN_TIMEOUT_MS, interval: 50 },
    );

    expect(finish?.outcome).toBe(RunOutcome.Idle);
    expect(app.modelCalls[1]?.messages.at(-1)).toMatchObject({ role: 'tool', content: 'local-secret' });
    expect(finish?.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'The secret is local-secret' });
  });
});
