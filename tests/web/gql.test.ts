import { parse } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dataOf, operationNameOf, RequestError, request } from '../../web/lib/gql.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the client', () => {
  it('sends only the operation name and variables, to the upstream it names', async () => {
    const fetch = vi.fn(async () => Response.json({ data: { pools: [] } }));
    vi.stubGlobal('fetch', fetch);
    const document = parse('query Pools($limit: Int!) { pools(limit: $limit) { id } }\nfragment F on Pool { id }');
    await expect(request('llm-router', document, { limit: 5 })).resolves.toEqual({ pools: [] });
    expect(fetch).toHaveBeenCalledWith('/api/llm-router/graphql', expect.objectContaining({ method: 'POST' }));
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ operationName: 'Pools', variables: { limit: 5 } });
  });

  it("throws the answer's first error, with its code", () => {
    expect(() =>
      dataOf({ errors: [{ message: 'Sign in first.', extensions: { code: 'UNAUTHENTICATED' } }] }, 401),
    ).toThrow(RequestError);
    expect(() => dataOf({}, 502)).toThrow(/HTTP 502/);
  });

  it('names the operation, skipping fragments', () => {
    expect(operationNameOf(parse('fragment F on T { id }\nmutation Save { save }'))).toBe('Save');
  });
});
