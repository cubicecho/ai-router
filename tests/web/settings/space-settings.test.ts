import { spaceDoorUrls } from '../../../web/spaces/settings/doors.ts';
import {
  placementOf,
  placementValueOf,
  runnerModelError,
  spaceModelName,
} from '../../../web/spaces/settings/runner-draft.ts';
import { slugError, slugFromName } from '../../../web/spaces/settings/slug.ts';

describe('spaceDoorUrls', () => {
  it('builds the two doors under /s/<slug>', () => {
    expect(spaceDoorUrls('http://ai-router.lan:3000/', 'default')).toEqual({
      models: 'http://ai-router.lan:3000/s/default/v1',
      tools: 'http://ai-router.lan:3000/s/default/mcp',
    });
  });
});

describe('runner placement', () => {
  it('round-trips a worker, a machine and anywhere', () => {
    for (const placement of [
      { workerId: 'w1', machineId: null },
      { workerId: null, machineId: 'm1' },
      { workerId: null, machineId: null },
    ]) {
      expect(placementOf(placementValueOf(placement))).toEqual(placement);
    }
  });

  it('prefers the worker when a row has both', () => {
    expect(placementValueOf({ workerId: 'w1', machineId: 'm1' })).toBe('worker:w1');
  });
});

describe('runnerModelError', () => {
  const models = [spaceModelName('ollama', 'qwen3:32b')];

  it('takes the space’s models for agent-core', () => {
    expect(runnerModelError('agent-core', 'ollama/qwen3:32b', models)).toBeUndefined();
    expect(runnerModelError('agent-core', 'sonnet', models)).toBeDefined();
  });

  it('takes Claude Code’s names for claude', () => {
    expect(runnerModelError('claude', 'opus', models)).toBeUndefined();
    expect(runnerModelError('claude', 'ollama/qwen3:32b', models)).toBeDefined();
  });

  it('asks for a model when none is picked', () => {
    expect(runnerModelError('claude', '', models)).toBe('Pick a model.');
  });
});

describe('slugs', () => {
  it('suggests one from a name', () => {
    expect(slugFromName('  My Space! 2 ')).toBe('my-space-2');
  });

  it('checks one as the database does', () => {
    expect(slugError('my-space')).toBeUndefined();
    expect(slugError('-no')).toBeDefined();
    expect(slugError('No')).toBeDefined();
  });
});
