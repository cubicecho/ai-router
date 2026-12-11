import { affinityKey } from '../../server/pools/affinity.ts';

const CHAT = {
  messages: [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: 'Hello' },
    { role: 'assistant', content: 'Hi' },
    { role: 'user', content: 'More' },
  ],
};

describe('affinityKey', () => {
  it('takes X-Session-Id, then prompt_cache_key, then user', () => {
    const body = { ...CHAT, prompt_cache_key: 'cache', user: 'ann' };
    expect(affinityKey(body, 'session')).toBe('session');
    expect(affinityKey(body, undefined)).toBe('cache');
    expect(affinityKey({ ...CHAT, user: 'ann' }, '')).toBe('ann');
  });

  it('hashes the system messages and the first user message, so a conversation keeps one key as it grows', () => {
    const opening = { messages: CHAT.messages.slice(0, 2) };
    const key = affinityKey(opening, undefined);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(affinityKey(CHAT, undefined)).toBe(key);
    const other = {
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Bye' },
      ],
    };
    expect(affinityKey(other, undefined)).not.toBe(key);
  });

  it('has none for a body with no messages and no key', () => {
    expect(affinityKey({ input: 'embed me' }, undefined)).toBeUndefined();
    expect(affinityKey({ messages: [] }, undefined)).toBeUndefined();
  });
});
