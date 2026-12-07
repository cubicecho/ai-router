import { describe, expect, it } from 'vitest';
import {
  argumentsTemplate,
  defaultSelector,
  describeSource,
  describeTimeout,
  headersError,
  nameError,
  oauthResultOf,
  registryEntryOf,
  SourceType,
  schemaArgumentNames,
  serverMcpPath,
  slugify,
  sourceOf,
  suggestServerName,
  transportOf,
  workspaceMcpPath,
} from '../../web/tools/shapes.ts';

describe('transportOf', () => {
  it('reads a streamable HTTP server with its URL and headers', () => {
    expect(
      transportOf({ type: 'streamable-http', url: 'https://a.example/mcp', headers: { Authorization: 'x', n: 1 } }),
    ).toEqual({ type: 'streamable-http', url: 'https://a.example/mcp', headers: { Authorization: 'x' } });
  });

  it('reads a program, and anything it does not know as one', () => {
    expect(transportOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg'], cwd: '/srv' })).toEqual({
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'pkg'],
      cwd: '/srv',
    });
    expect(transportOf({ type: 'sse', url: 'https://a.example/sse' })).toEqual({
      type: 'stdio',
      command: '',
      args: [],
      cwd: undefined,
    });
  });
});

describe('sourceOf and describeSource', () => {
  it('names each source', () => {
    expect(describeSource(sourceOf({ type: 'npm', package: 'pkg', version: '1.0.0' }))).toBe('npm: pkg@1.0.0');
    expect(describeSource(sourceOf({ type: 'registry', registry: 'official', serverName: 'io.x/y' }))).toBe(
      'official: io.x/y',
    );
    expect(describeSource(sourceOf({ type: 'remote' }))).toBe('Added by hand');
    expect(describeSource(sourceOf(null))).toBe('Added by hand');
  });
});

describe('names', () => {
  it('checks the name rule', () => {
    expect(nameError('github')).toBeUndefined();
    expect(nameError('GitHub')).toBeDefined();
    expect(nameError('a'.repeat(65))).toBeDefined();
  });

  it('suggests a name and a slug as mcp-router does', () => {
    expect(suggestServerName('io.github.owner/My Repo')).toBe('my-repo');
    expect(slugify('Acme backend!')).toBe('acme-backend');
  });

  it('gives each endpoint as a path only', () => {
    expect(serverMcpPath('github')).toBe('/mcp/github');
    expect(workspaceMcpPath('backend')).toBe('/mcp/w/backend');
  });
});

describe('headersError', () => {
  it('skips a blank row and refuses a repeated or broken one', () => {
    expect(headersError([{ key: '', value: '' }])).toBeUndefined();
    expect(
      headersError([
        { key: 'Authorization', value: 'a' },
        { key: 'authorization', value: 'b' },
      ]),
    ).toBe('Header 1: That header is listed twice.');
    expect(headersError([{ key: 'X-A', value: 'a\nb' }])).toBe('Header 1: A header value cannot hold a line break.');
  });
});

describe('defaultSelector', () => {
  it('starts on the first choice when there is no npm package', () => {
    const entry = registryEntryOf({
      name: 'io.x/y',
      packages: [{ registryType: 'pypi', identifier: 'y' }],
      remotes: [{ type: 'npm', url: 'https://y.example/mcp' }],
    });

    expect(entry === undefined ? '' : defaultSelector(entry)).toBe('0');
  });

  it('has nothing to start on for an entry with no choices', () => {
    const entry = registryEntryOf({ name: 'io.x/y' });

    expect(entry === undefined ? undefined : defaultSelector(entry)).toBe('');
  });
});

describe('registryEntryOf', () => {
  const entry = registryEntryOf({
    server: {
      name: 'io.github.owner/repo',
      title: 'Repo',
      packages: [
        { registryType: 'pypi', identifier: 'repo-mcp' },
        {
          registryType: 'npm',
          identifier: '@owner/repo',
          version: '2.0.0',
          environmentVariables: [{ name: 'TOKEN', isRequired: true, isSecret: true }],
        },
      ],
      remotes: [{ type: 'streamable-http', url: 'https://repo.example/mcp' }],
    },
  });

  it('lists each package, then each remote, with the selector installServer takes', () => {
    expect(entry?.choices.map((choice) => [choice.selector, choice.label])).toEqual([
      ['0', 'pypi: repo-mcp'],
      ['1', 'npm: @owner/repo@2.0.0'],
      ['remote:0', 'streamable-http: https://repo.example/mcp'],
    ]);
    expect(entry?.choices[1]?.envVars[0]).toMatchObject({ name: 'TOKEN', isRequired: true });
  });

  it('starts on the npm package', () => {
    expect(entry === undefined ? '' : defaultSelector(entry)).toBe('1');
  });

  it('keeps each package’s registry type, and none for a remote', () => {
    expect(entry?.choices.map((choice) => choice.registryType)).toEqual(['pypi', SourceType.Npm, undefined]);
  });

  it('skips an entry with no name', () => {
    expect(registryEntryOf({ server: {} })).toBeUndefined();
  });
});

describe('oauthResultOf', () => {
  it('reads only the sign-in window’s message for this server', () => {
    expect(oauthResultOf({ type: 'mcp-router-oauth', server: 'a', ok: true }, 'a')).toEqual({ ok: true });
    expect(oauthResultOf({ type: 'mcp-router-oauth', server: 'b', ok: true }, 'a')).toBeUndefined();
    expect(oauthResultOf({ type: 'other', server: 'a', ok: true }, 'a')).toBeUndefined();
  });
});

describe('describeTimeout', () => {
  it('says whose timeout it is', () => {
    expect(describeTimeout(300_000, null)).toBe('5 min');
    expect(describeTimeout(null, 90_000)).toBe('90 s (the default)');
    expect(describeTimeout(null, null)).toBe('The default');
  });
});

describe('schemaArgumentNames', () => {
  it('names the properties an input schema lists', () => {
    expect(schemaArgumentNames({ type: 'object', properties: { query: {}, limit: {} } })).toEqual(['query', 'limit']);
  });

  it('names none for a schema without properties', () => {
    expect(schemaArgumentNames(null)).toEqual([]);
  });
});

describe('argumentsTemplate', () => {
  it('writes each argument empty, as JSON to fill in', () => {
    expect(JSON.parse(argumentsTemplate(['topic', 'tone']))).toEqual({ topic: '', tone: '' });
  });

  it('writes an empty object when there are none', () => {
    expect(argumentsTemplate([])).toBe('{}');
  });
});
