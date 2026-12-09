import { listSearchOf, matchesSearch } from '../../web/lib/search.ts';

describe('matchesSearch', () => {
  const ollama = ['ollama', 'http://ollama.lan:11434/v1'];

  it('matches every row while nothing is typed', () => {
    expect(matchesSearch('', ollama)).toBe(true);
    expect(matchesSearch('   ', ollama)).toBe(true);
  });

  it('matches a word in any field, whatever its case', () => {
    expect(matchesSearch('OLLAMA', ollama)).toBe(true);
    expect(matchesSearch('11434', ollama)).toBe(true);
    expect(matchesSearch('openai', ollama)).toBe(false);
  });

  it('needs every word, each in any field', () => {
    expect(matchesSearch('ollama lan', ollama)).toBe(true);
    expect(matchesSearch('ollama openai', ollama)).toBe(false);
  });

  it('skips fields that are empty', () => {
    expect(matchesSearch('npx', ['github', null, undefined, 'npx -y server'])).toBe(true);
  });
});

describe('listSearchOf', () => {
  it('keeps a search that was typed, and nothing else', () => {
    expect(listSearchOf({ q: 'ollama', other: 1 })).toEqual({ q: 'ollama' });
    expect(listSearchOf({ q: '' })).toEqual({});
    expect(listSearchOf({ q: 3 })).toEqual({});
  });
});
