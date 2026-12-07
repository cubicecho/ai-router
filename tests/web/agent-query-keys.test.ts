import { partialMatchKey } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { MODEL_CHOICES_KEY, WORKSPACE_CHOICES_KEY } from '../../web/agents/query-keys.ts';

// A record's key is its list's key and its id, so a key under a list could be read as a record's.

const AGENTS_KEY = ['agent-router', 'agents'];
const WORKSPACES_KEY = ['agent-router', 'workspaces'];

describe('the Agents area choice keys', () => {
  it.each([
    { name: 'model choices', key: MODEL_CHOICES_KEY, list: AGENTS_KEY },
    { name: 'model choices', key: MODEL_CHOICES_KEY, list: WORKSPACES_KEY },
    { name: 'workspace choices', key: WORKSPACE_CHOICES_KEY, list: AGENTS_KEY },
    { name: 'workspace choices', key: WORKSPACE_CHOICES_KEY, list: WORKSPACES_KEY },
  ])('keep the $name out from under $list', ({ key, list }) => {
    const isUnderList = partialMatchKey(key, list);

    expect(isUnderList).toBe(false);
  });
});
