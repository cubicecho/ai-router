import { takeoverOf } from '../../../web/machines/attached-run.ts';
import {
  harnessesOf,
  harnessText,
  localServersOf,
  workerCommandsFor,
  workspacesOf,
} from '../../../web/machines/worker-facts.ts';

describe('harnessesOf', () => {
  it('reads what a worker said at hello', () => {
    const harnesses = harnessesOf([
      { name: 'agent-core', models: [] },
      { name: 'claude', models: ['sonnet', 'opus', 7] },
      { models: ['x'] },
      'junk',
    ]);
    expect(harnesses).toEqual([
      { name: 'agent-core', models: [] },
      { name: 'claude', models: ['sonnet', 'opus'] },
    ]);
    expect(harnesses.map(harnessText)).toEqual(['agent-core: any /v1 model', 'claude: sonnet, opus']);
  });

  it('says any model of a harness that calls /v1 is any /v1 model, and of claude any model', () => {
    expect(harnessText({ name: 'opencode', models: [] })).toBe('opencode: any /v1 model');
    expect(harnessText({ name: 'opencode', models: ['ollama/qwen3'] })).toBe('opencode: ollama/qwen3');
    expect(harnessText({ name: 'claude', models: [] })).toBe('claude: any model');
  });

  it('reads anything else as none', () => {
    expect(harnessesOf(null)).toEqual([]);
  });
});

describe('workspacesOf', () => {
  it('reads null as any workspace', () => {
    expect(workspacesOf(null)).toBeNull();
    expect(workspacesOf(['default', 3])).toEqual(['default']);
  });
});

describe('localServersOf', () => {
  it('reads the names a worker said, and anything else as none', () => {
    expect(localServersOf(['git', 3, 'files'])).toEqual(['git', 'files']);
    expect(localServersOf(null)).toEqual([]);
  });
});

describe('workerCommandsFor', () => {
  it('points both commands at the app', () => {
    const commands = workerCommandsFor('http://ai-router.lan:3000');
    expect(commands.checkout).toBe('AI_ROUTER_URL=http://ai-router.lan:3000 npm run ai-router-worker');
    expect(commands.docker).toContain('-e AI_ROUTER_URL=http://ai-router.lan:3000');
  });
});

describe('takeoverOf', () => {
  const run = (id: string, taskId: string, harness = 'claude', terminalOpen = true) => ({
    id,
    harness,
    status: 'running',
    terminalOpen,
    task: { id: taskId },
  });

  it('finds the running claude run of the same task that took the terminal over', () => {
    const attached = { runId: 'r1', harness: 'claude', taskId: 't1' };
    expect(takeoverOf(attached, [run('r1', 't1')])).toBeUndefined();
    expect(takeoverOf(attached, [run('r9', 't2'), run('r2', 't1')])).toBe('r2');
  });

  it('skips a run whose terminal is not open, or that is not claude', () => {
    const attached = { runId: 'r1', harness: 'claude', taskId: 't1' };
    expect(takeoverOf(attached, [run('r2', 't1', 'claude', false), run('r3', 't1', 'agent-core')])).toBeUndefined();
  });

  it('follows a later running opencode run of the task, whose TUI opens once Attach sends its size', () => {
    const attached = { runId: 'r1', harness: 'opencode', taskId: 't1' };
    expect(takeoverOf(attached, [run('r2', 't1', 'opencode', false)])).toBe('r2');
  });

  it('follows nothing for a run whose task was not read', () => {
    expect(takeoverOf({ runId: 'r1', harness: 'claude', taskId: null }, [run('r2', 't1')])).toBeUndefined();
  });
});
