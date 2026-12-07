import { describe, expect, it } from 'vitest';
import {
  ANY_WORKER,
  isLocalWorker,
  localFirst,
  WorkerStatus,
  workerCommandOf,
  workerLabelOf,
  workerModelsOf,
  workerNameError,
  workerNamesOf,
  workerStatusOf,
} from '../../web/workers/shapes.ts';

const SEEN = '2026-11-25T10:00:00.000Z';

describe("the UI's workers", () => {
  it('know the built-in worker by its name', () => {
    expect(isLocalWorker({ name: 'local' })).toBe(true);
    expect(isLocalWorker({ name: 'build-box' })).toBe(false);
  });

  it('put local first and keep the rest in order', () => {
    const rows = [{ name: 'alpha' }, { name: 'local' }, { name: 'zeta' }];
    expect(localFirst(rows).map((row) => row.name)).toEqual(['local', 'alpha', 'zeta']);
    expect(rows.map((row) => row.name)).toEqual(['alpha', 'local', 'zeta']);
  });

  it('add the host to a name only when the worker has said it', () => {
    expect(workerLabelOf({ name: 'build-box', host: 'ci-03' })).toBe('build-box (ci-03)');
    expect(workerLabelOf({ name: 'build-box', host: null })).toBe('build-box');
  });

  it('name a workspace’s pins in the order it prefers them, or any worker when it has none', () => {
    expect(workerNamesOf([{ name: 'zeta' }, { name: 'local' }])).toBe('zeta, local');
    expect(workerNamesOf([])).toBe(ANY_WORKER);
  });

  it('read a status from whether the worker is on, connected, and ever has been', () => {
    const on = { enabled: true };
    expect(workerStatusOf({ ...on, name: 'local', lastSeenAt: null, online: true })).toBe(WorkerStatus.BuiltIn);
    expect(workerStatusOf({ ...on, name: 'build-box', lastSeenAt: null, online: false })).toBe(WorkerStatus.NeverSeen);
    expect(workerStatusOf({ ...on, name: 'build-box', lastSeenAt: SEEN, online: false })).toBe(WorkerStatus.Offline);
    expect(workerStatusOf({ ...on, name: 'build-box', lastSeenAt: SEEN, online: true })).toBe(WorkerStatus.Online);
    expect(workerStatusOf({ name: 'local', lastSeenAt: null, online: true, enabled: false })).toBe(WorkerStatus.Off);
  });

  it('say which models a worker may run', () => {
    expect(workerModelsOf({ models: ['box/llama', null], providers: [] })).toBe('Its own loop: box/llama');
    expect(workerModelsOf({ models: [], providers: [{ id: 'p1', name: 'ollama' }] })).toBe('Providers: ollama');
    expect(workerModelsOf({ models: [], providers: [] })).toBe('Every provider');
  });

  it('refuse a name the server would, and the built-in worker’s', () => {
    for (const name of ['build-box', 'ci.03', 'a_b', '  padded  ']) {
      expect(workerNameError(name)).toBeUndefined();
    }
    for (const name of ['', 'Build', '-lead', 'has space', 'local']) {
      expect(workerNameError(name)).toBeDefined();
    }
  });

  it('write the command that starts a worker', () => {
    expect(workerCommandOf('http://agent-router.lan:3100', 'aiw_abc')).toBe(
      'AGENT_ROUTER_URL=http://agent-router.lan:3100 AGENT_ROUTER_WORKER_KEY=aiw_abc WORKER_CONFIG=./worker.json agent-router-worker',
    );
  });
});
