import { apiKeyChangeOf } from '../../../web/providers/api-key.ts';
import { nameError } from '../../../web/providers/names.ts';

describe('apiKeyChangeOf', () => {
  it('keeps the key when the box is left empty', () => {
    expect(apiKeyChangeOf('  ', false)).toEqual({ kind: 'keep' });
  });

  it('sets a typed key, trimmed', () => {
    expect(apiKeyChangeOf(' sk-123 ', false)).toEqual({ kind: 'set', apiKey: 'sk-123' });
  });

  it('clears the key when asked, whatever was typed', () => {
    expect(apiKeyChangeOf('sk-123', true)).toEqual({ kind: 'clear' });
  });
});

describe('nameError', () => {
  it('takes a name that can prefix a model or a tool', () => {
    expect(nameError('open-router_2')).toBeUndefined();
  });

  it.each(['', 'has/slash', 'has workspace', '-leading'])('refuses %j', (name) => {
    expect(nameError(name)).toBeDefined();
  });
});
