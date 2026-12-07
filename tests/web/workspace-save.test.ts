import { describe, expect, it } from 'vitest';
import type { McpWorkspaceMemberFieldsFragment } from '../../web/__generated__/mcp-router.ts';
import { type ServerTransport, STDIO, STREAMABLE_HTTP } from '../../web/tools/shapes.ts';
import { type MemberDraft, membersOf } from '../../web/tools/workspace-save.ts';

/**
 * Builds a draft with no overrides, included and on.
 *
 * @param given - What the test sets.
 * @returns The draft.
 */
const draft = (given: Partial<MemberDraft> & Pick<MemberDraft, 'serverId'>): MemberDraft => ({
  included: true,
  enabled: true,
  env: [],
  args: '',
  url: '',
  headers: [],
  ...given,
});

/**
 * Builds a stored member with no overrides.
 *
 * @param given - What the test sets.
 * @returns The member, as read.
 */
const stored = (
  given: Partial<McpWorkspaceMemberFieldsFragment> & Pick<McpWorkspaceMemberFieldsFragment, 'serverId'>,
): McpWorkspaceMemberFieldsFragment => ({
  id: `member-${given.serverId}`,
  enabled: true,
  env: null,
  args: null,
  headers: null,
  url: null,
  ...given,
});

const PROGRAM: ServerTransport = { type: STDIO, command: 'npx', args: [] };
const REMOTE: ServerTransport = { type: STREAMABLE_HTTP, url: 'https://a.example/mcp', headers: {} };

describe('membersOf', () => {
  it('keeps every member as stored while the servers are not loaded', () => {
    const members = [
      stored({ serverId: 'files', env: { ROOT: '/srv' } }),
      stored({ serverId: 'docs', url: 'https://a.example/mcp/docs', enabled: false }),
    ];
    const drafts = [draft({ serverId: 'files' }), draft({ serverId: 'docs', enabled: false })];

    const saved = membersOf(drafts, new Map(), members);

    expect(saved).toEqual([
      { serverId: 'files', enabled: true, env: { ROOT: '/srv' } },
      { serverId: 'docs', enabled: false, url: 'https://a.example/mcp/docs' },
    ]);
  });

  it('keeps a member as stored when its server is missing from the list', () => {
    const members = [stored({ serverId: 'files' }), stored({ serverId: 'far', args: ['--deep'] })];
    const drafts = [draft({ serverId: 'files', args: 'one' }), draft({ serverId: 'far' })];

    const saved = membersOf(drafts, new Map([['files', PROGRAM]]), members);

    expect(saved).toEqual([
      { serverId: 'files', enabled: true, args: ['one'] },
      { serverId: 'far', enabled: true, args: ['--deep'] },
    ]);
  });

  it('drops a draft that is not included', () => {
    const drafts = [draft({ serverId: 'files', included: false })];

    const saved = membersOf(drafts, new Map([['files', PROGRAM]]), [stored({ serverId: 'files' })]);

    expect(saved).toEqual([]);
  });

  it('omits a URL the same as the server’s own, and empty overrides', () => {
    const drafts = [draft({ serverId: 'docs', url: ' https://a.example/mcp ' })];

    const saved = membersOf(drafts, new Map([['docs', REMOTE]]), []);

    expect(saved).toEqual([{ serverId: 'docs', enabled: true }]);
  });

  it('takes only the overrides the server’s transport takes', () => {
    const drafts = [
      draft({ serverId: 'docs', url: 'https://a.example/mcp/docs', args: 'ignored', env: [{ key: 'A', value: '1' }] }),
    ];

    const saved = membersOf(drafts, new Map([['docs', REMOTE]]), []);

    expect(saved).toEqual([{ serverId: 'docs', enabled: true, url: 'https://a.example/mcp/docs' }]);
  });
});
