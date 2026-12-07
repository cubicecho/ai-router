import { parse } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dataOf, isSignedOut, operationNameOf, RequestError, request, UNAUTHENTICATED } from '../../web/lib/gql.ts';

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

  it('hands the signal it is given to fetch', async () => {
    const fetch = vi.fn(async () => Response.json({ data: { pools: [] } }));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();

    await request(
      'llm-router',
      parse('query Pools($limit: Int!) { pools(limit: $limit) { id } }'),
      { limit: 5 },
      signal,
    );

    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.signal).toBe(signal);
  });

  it("throws the answer's first error, with its code", () => {
    expect(() =>
      dataOf({ errors: [{ message: 'Sign in first.', extensions: { code: 'UNAUTHENTICATED' } }] }, 'No data.'),
    ).toThrow(RequestError);
    expect(() => dataOf({}, 'No data.')).toThrow('No data.');
  });

  it('names the operation, skipping fragments', () => {
    expect(operationNameOf(parse('fragment F on T { id }\nmutation Save { save }'))).toBe('Save');
  });

  it('turns an answer that is not JSON into a RequestError naming its status', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>Bad gateway</html>', { status: 502 }));

    const answer = request('llm-router', parse('query Pools($limit: Int!) { pools(limit: $limit) { id } }'), {
      limit: 5,
    });

    await expect(answer).rejects.toThrow(RequestError);
    await expect(answer).rejects.toThrow(/HTTP 502/);
  });
});

describe('isSignedOut', () => {
  it.each([
    {
      name: 'a refusal for a missing session',
      error: new RequestError('Sign in first.', UNAUTHENTICATED),
      expected: true,
    },
    { name: 'a refusal with another code', error: new RequestError('No such pool.', 'NOT_FOUND'), expected: false },
    { name: 'a plain error', error: new Error(UNAUTHENTICATED), expected: false },
  ])('answers $expected for $name', ({ error, expected }) => {
    const isLost = isSignedOut(error);

    expect(isLost).toBe(expected);
  });
});
