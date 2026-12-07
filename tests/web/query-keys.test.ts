import { partialMatchKey } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  AGENT_CHANGE_KEYS,
  WORKSPACE_CHANGE_KEYS as AGENT_WORKSPACE_CHANGE_KEYS,
  agentKeys,
  MODEL_CHOICES_KEY,
  PROVIDER_CHANGE_KEYS,
  WORKER_CHANGE_KEYS,
  WORKSPACE_CHOICES_KEY,
} from '../../web/agents/query-keys.ts';
import { llmKeys } from '../../web/models/query-keys.ts';
import { SCOPE_SERVER, SCOPE_WORKSPACE } from '../../web/tools/capability-scope.ts';
import {
  WORKSPACE_CHANGE_KEYS as MCP_WORKSPACE_CHANGE_KEYS,
  mcpKeys,
  SERVER_CHANGE_KEYS,
} from '../../web/tools/query-keys.ts';

/** Every key a factory makes, each function called with sample arguments. */
function keysOf(factory: Record<string, unknown>): { name: string; key: readonly unknown[] }[] {
  const samples: Record<string, unknown[]> = {
    runPage: [{}, 10, 0],
    runSessions: ['workspace', 'agent', 1],
    registryServers: ['official', 'git'],
    scopeTools: [{ kind: SCOPE_SERVER, id: 'id', name: 'git' }],
    scopeResources: [{ kind: SCOPE_WORKSPACE, id: 'id', slug: 'main' }],
    scopePrompts: [{ kind: SCOPE_SERVER, id: 'id', name: 'git' }],
    scopeActivity: [{ kind: SCOPE_WORKSPACE, id: 'id', slug: 'main' }],
  };
  return Object.entries(factory).map(([name, make]) => ({
    name,
    key: typeof make === 'function' ? make(...(samples[name] ?? ['id'])) : (make as readonly unknown[]),
  }));
}

describe.each([
  { upstream: 'agent-router', factory: agentKeys },
  { upstream: 'llm-router', factory: llmKeys },
  { upstream: 'mcp-router', factory: mcpKeys },
])('the $upstream keys', ({ upstream, factory }) => {
  it.each(keysOf(factory))('start $name with the upstream', ({ key }) => {
    expect(key[0]).toBe(upstream);
  });
});

describe.each([
  {
    upstream: 'agent-router',
    sets: [AGENT_CHANGE_KEYS, WORKER_CHANGE_KEYS, PROVIDER_CHANGE_KEYS, AGENT_WORKSPACE_CHANGE_KEYS],
  },
  { upstream: 'mcp-router', sets: [SERVER_CHANGE_KEYS, MCP_WORKSPACE_CHANGE_KEYS] },
])('the $upstream change sets', ({ upstream, sets }) => {
  it('hold only keys of their upstream', () => {
    const firsts = sets.flat().map((key) => key[0]);

    expect(new Set(firsts)).toEqual(new Set([upstream]));
  });
});

// A record's key is its list's key and its id, so a key under a list could be read as a record's.
describe('the Agents area choice keys', () => {
  it.each([
    { name: 'model choices', key: MODEL_CHOICES_KEY, list: agentKeys.agents },
    { name: 'model choices', key: MODEL_CHOICES_KEY, list: agentKeys.workspaces },
    { name: 'workspace choices', key: WORKSPACE_CHOICES_KEY, list: agentKeys.agents },
    { name: 'workspace choices', key: WORKSPACE_CHOICES_KEY, list: agentKeys.workspaces },
  ])('keep the $name out from under $list', ({ key, list }) => {
    const isUnderList = partialMatchKey(key, list);

    expect(isUnderList).toBe(false);
  });
});

describe('the Tools area scope keys', () => {
  it("sit under their server's or workspace's key", () => {
    const server = mcpKeys.scopeTools({ kind: SCOPE_SERVER, id: 's1', name: 'git' });
    const workspace = mcpKeys.scopeActivity({ kind: SCOPE_WORKSPACE, id: 'w1', slug: 'main' });

    expect(partialMatchKey(server, mcpKeys.server('s1'))).toBe(true);
    expect(partialMatchKey(workspace, mcpKeys.workspace('w1'))).toBe(true);
  });
});
