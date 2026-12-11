import {
  addedTwiceError,
  argsFromText,
  missingValueError,
  SecretAction,
  secretEntriesFrom,
  secretEntriesOf,
  serverValuesOf,
  storedSecretsError,
  storedSecretsOf,
  textFromArgs,
} from '../../../web/servers/server-draft.ts';

const DRAFT = {
  name: ' github ',
  isolation: 'none' as const,
  keepWarm: true,
  url: ' https://mcp.example.com/mcp ',
  command: ' npx ',
  argsText: '-y\n\n pkg \n',
};

describe('serverValuesOf', () => {
  it('keeps only the URL for a url server', () => {
    expect(serverValuesOf({ ...DRAFT, kind: 'url' })).toEqual({
      name: 'github',
      kind: 'url',
      isolation: 'none',
      keepWarm: true,
      url: 'https://mcp.example.com/mcp',
      command: null,
      args: [],
    });
  });

  it('keeps only the command and its arguments for a command server', () => {
    expect(serverValuesOf({ ...DRAFT, kind: 'command' })).toEqual({
      name: 'github',
      kind: 'command',
      isolation: 'none',
      keepWarm: true,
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

  it('starts an edit with every stored name kept', () => {
    expect(storedSecretsOf(['A', 'B'])).toEqual([
      { name: 'A', action: SecretAction.Keep, value: '' },
      { name: 'B', action: SecretAction.Keep, value: '' },
    ]);
  });

  it('sends nothing while every stored name is kept and none is added', () => {
    expect(secretEntriesFrom(storedSecretsOf(['A', 'B']), [{ key: '', value: '' }])).toBeNull();
  });

  it('keeps, replaces and removes each stored name on its own, then adds the new ones', () => {
    const stored = [
      { name: 'A', action: SecretAction.Keep, value: '' },
      { name: 'B', action: SecretAction.Replace, value: 'b2' },
      { name: 'C', action: SecretAction.Remove, value: '' },
    ];
    expect(secretEntriesFrom(stored, [{ key: ' D ', value: 'd1' }])).toEqual([
      { name: 'A', keep: true },
      { name: 'B', value: 'b2' },
      { name: 'D', value: 'd1' },
    ]);
  });

  it('names a stored name replaced with nothing, and one added twice', () => {
    const stored = [{ name: 'Authorization', action: SecretAction.Replace, value: '' }];
    expect(storedSecretsError(stored, 'header')).toBe(
      'Give the header Authorization a new value, or keep the stored one.',
    );
    expect(addedTwiceError([{ key: 'authorization', value: 'x' }], stored, 'header')).toBe(
      'The header authorization is stored already: replace it above.',
    );
    expect(addedTwiceError([{ key: 'X-Other', value: 'x' }], stored, 'header')).toBeUndefined();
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
