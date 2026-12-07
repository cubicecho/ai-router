import { describe, expect, it } from 'vitest';
import { ConfigError, readConfig } from '../../server/config.ts';
import { AUTH_CONFIG_DEFAULTS } from '../../server/defaults.ts';
import { TEST_SECRET } from './helpers.ts';

const OIDC = { OIDC_ISSUER: 'https://id.test', OIDC_CLIENT_ID: 'ai-router', OIDC_CLIENT_SECRET: 'shh' };

describe('readConfig', () => {
  it('refuses a deployment nobody could sign in to', () => {
    expect(() => readConfig({})).toThrow(ConfigError);
  });

  it('takes the trusted network alone, with no secret', () => {
    const config = readConfig({ SECURE_LOCAL_NET: 'true' });
    expect(config.secureLocalNet).toBe(true);
    expect(config.oidc).toBeNull();
  });

  it('refuses a short session secret with a provider', () => {
    expect(() => readConfig({ ...OIDC, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
  });

  it('takes a provider with a long session secret, under the default name', () => {
    const config = readConfig({ ...OIDC, SESSION_SECRET: TEST_SECRET });

    expect(config.oidc?.name).toBe(AUTH_CONFIG_DEFAULTS.providerName);
  });

  it('refuses part of a provider', () => {
    expect(() => readConfig({ OIDC_ISSUER: 'https://id.test', SECURE_LOCAL_NET: '1' })).toThrow(/together/);
  });

  it('reads each upstream, and leaves an unset one null', () => {
    const config = readConfig({
      SECURE_LOCAL_NET: '1',
      AGENT_ROUTER_URL: 'http://agents.lan:3100',
      AGENT_ROUTER_ADMIN_TOKEN: 'token',
      MCP_ROUTER_API_KEY: '   ',
    });
    expect(config.upstreams['agent-router']).toEqual({
      baseUrl: new URL('http://agents.lan:3100'),
      credential: 'token',
    });
    expect(config.upstreams['llm-router']).toEqual({ baseUrl: null, credential: null });
    expect(config.upstreams['mcp-router'].credential).toBeNull();
  });

  it('refuses an upstream URL that is not http', () => {
    expect(() => readConfig({ SECURE_LOCAL_NET: '1', LLM_ROUTER_URL: 'ftp://models' })).toThrow(/LLM_ROUTER_URL/);
  });
});
