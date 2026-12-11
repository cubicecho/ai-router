import { readPastedConfig } from '../../web/servers/pasted-config.ts';

// biome-ignore lint/suspicious/noTemplateCurlyInString: a config's placeholder, written as the config writes it.
const PLACEHOLDER = '${TOKEN}';

describe('readPastedConfig', () => {
  it("reads Claude Desktop's mcpServers, a server each in order", () => {
    const text = JSON.stringify({
      mcpServers: {
        github: {
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-github'],
          env: { GITHUB_TOKEN: 'ghp_x' },
        },
        docs: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer t' } },
      },
    });

    expect(readPastedConfig(text)).toEqual({
      servers: [
        {
          name: 'github',
          kind: 'command',
          url: '',
          command: 'npx',
          argsText: '-y\n@modelcontextprotocol/server-github',
          secrets: [{ key: 'GITHUB_TOKEN', value: 'ghp_x' }],
        },
        {
          name: 'docs',
          kind: 'url',
          url: 'https://mcp.example.com/mcp',
          command: '',
          argsText: '',
          secrets: [{ key: 'Authorization', value: 'Bearer t' }],
        },
      ],
    });
  });

  it("reads VS Code's servers, each with a type", () => {
    const text = JSON.stringify({
      servers: {
        files: { type: 'stdio', command: 'node', args: ['server.js'] },
        remote: { type: 'http', url: 'https://remote.example.com/mcp' },
      },
    });

    const result = readPastedConfig(text);

    expect(result).toMatchObject({
      servers: [
        { name: 'files', kind: 'command', command: 'node', argsText: 'server.js', secrets: [] },
        { name: 'remote', kind: 'url', url: 'https://remote.example.com/mcp', secrets: [] },
      ],
    });
  });

  it('reads one named entry, with or without the braces around it', () => {
    const entry = '"fs": { "command": "npx", "args": ["-y", "server-fs", "/tmp"] }';
    const expected = { servers: [{ name: 'fs', kind: 'command', command: 'npx', argsText: '-y\nserver-fs\n/tmp' }] };

    expect(readPastedConfig(`{ ${entry} }`)).toMatchObject(expected);
    expect(readPastedConfig(entry)).toMatchObject(expected);
  });

  it('reads a bare body, leaving the name to be typed', () => {
    expect(readPastedConfig('{ "url": "https://mcp.example.com/mcp" }')).toEqual({
      servers: [{ name: '', kind: 'url', url: 'https://mcp.example.com/mcp', command: '', argsText: '', secrets: [] }],
    });
  });

  it('forgives trailing commas and writes numbers in an environment as strings', () => {
    const text = '{ "mcpServers": { "db": { "command": "db-mcp", "args": [5432,], "env": { "PORT": 8080, }, }, }, }';

    expect(readPastedConfig(text)).toMatchObject({
      servers: [{ name: 'db', argsText: '5432', secrets: [{ key: 'PORT', value: '8080' }] }],
    });
  });

  it('leaves a placeholder as written, for the person to fill in', () => {
    const text = JSON.stringify({
      api: { url: 'https://api.example.com/mcp', headers: { Authorization: PLACEHOLDER } },
    });

    expect(readPastedConfig(text)).toMatchObject({
      servers: [{ secrets: [{ key: 'Authorization', value: PLACEHOLDER }] }],
    });
  });

  it('says why when the paste is not JSON', () => {
    expect(readPastedConfig('{ "mcpServers": ')).toEqual({ error: expect.stringContaining('not JSON') });
    expect(readPastedConfig('   ')).toEqual({ error: expect.stringContaining('not JSON') });
  });

  it('says why when the JSON holds no server it can use', () => {
    expect(readPastedConfig('{ "mcpServers": {} }')).toEqual({ error: 'No server found in that config.' });
    expect(readPastedConfig('[1, 2]')).toEqual({ error: expect.stringMatching(/^An mcpServers config/) });
    expect(readPastedConfig('{ "old": { "type": "sse", "url": "https://x.example.com/sse" } }')).toEqual({
      error: expect.stringContaining('SSE'),
    });
  });
});
