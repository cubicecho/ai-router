import {
  argsFromText,
  missingValueError,
  rowsOfNames,
  secretEntriesOf,
  serverValuesOf,
  textFromArgs,
} from '../../../web/servers/server-draft.ts';

const DRAFT = { name: ' github ', url: ' https://mcp.example.com/mcp ', command: ' npx ', argsText: '-y\n\n pkg \n' };

describe('serverValuesOf', () => {
  it('keeps only the URL for a url server', () => {
    expect(serverValuesOf({ ...DRAFT, kind: 'url' })).toEqual({
      name: 'github',
      kind: 'url',
      url: 'https://mcp.example.com/mcp',
      command: null,
      args: [],
    });
  });

  it('keeps only the command and its arguments for a command server', () => {
    expect(serverValuesOf({ ...DRAFT, kind: 'command' })).toEqual({
      name: 'github',
      kind: 'command',
      url: null,
      command: 'npx',
      args: ['-y', 'pkg'],
    });
  });
});

describe('arguments', () => {
  it('reads one per line, skipping blanks', () => {
    expect(argsFromText('a\r\n\n  b c  \n')).toEqual(['a', 'b c']);
  });

  it('writes a stored list back, and nothing for what is not one', () => {
    expect(textFromArgs(['-y', 'pkg'])).toBe('-y\npkg');
    expect(textFromArgs(null)).toBe('');
    expect(textFromArgs({ a: 1 })).toBe('');
  });
});

describe('secrets', () => {
  it('drops unnamed rows and trims names', () => {
    expect(
      secretEntriesOf([
        { key: ' TOKEN ', value: 'x' },
        { key: '', value: 'stray' },
      ]),
    ).toEqual([{ name: 'TOKEN', value: 'x' }]);
  });

  it('starts a replace from the names, with no values', () => {
    expect(rowsOfNames(['A', 'B'])).toEqual([
      { key: 'A', value: '' },
      { key: 'B', value: '' },
    ]);
  });

  it('names the first row that still needs a value', () => {
    expect(
      missingValueError(
        [
          { key: 'A', value: '1' },
          { key: 'B', value: '' },
        ],
        'variable',
      ),
    ).toBe('Give the variable B a value.');
    expect(missingValueError([{ key: '', value: '' }], 'variable')).toBeUndefined();
  });
});
