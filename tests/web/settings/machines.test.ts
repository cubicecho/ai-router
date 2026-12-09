import { harnessesOf, harnessText, workerCommandsFor, workspacesOf } from '../../../web/machines/worker-facts.ts';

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
    expect(harnesses.map(harnessText)).toEqual(['agent-core: any model', 'claude: sonnet, opus']);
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

describe('workerCommandsFor', () => {
  it('points both commands at the app', () => {
    const commands = workerCommandsFor('http://ai-router.lan:3000');
    expect(commands.checkout).toBe('AI_ROUTER_URL=http://ai-router.lan:3000 npm run ai-router-worker');
    expect(commands.docker).toContain('-e AI_ROUTER_URL=http://ai-router.lan:3000');
  });
});
