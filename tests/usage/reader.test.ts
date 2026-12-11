import { createUsageReader, readUsage } from '../../server/usage/reader.ts';

/** The bytes of a text, as a body's chunk. */
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('reading the usage a provider reports', () => {
  it.each([
    ['a chat completion', { usage: { prompt_tokens: 4, completion_tokens: 2 } }, { inputTokens: 4, outputTokens: 2 }],
    ['a response', { usage: { input_tokens: 9, output_tokens: 1 } }, { inputTokens: 9, outputTokens: 1 }],
    [
      'a response event',
      { response: { usage: { input_tokens: 5, output_tokens: 3 } } },
      { inputTokens: 5, outputTokens: 3 },
    ],
    [
      'embeddings, with no output',
      { usage: { prompt_tokens: 6, total_tokens: 6 } },
      { inputTokens: 6, outputTokens: 0 },
    ],
  ])('reads %s', (_case, json, expected) => {
    expect(readUsage(json)).toEqual(expected);
  });

  it.each([
    ['no usage', { choices: [] }],
    ['a null usage', { response: { usage: null } }],
    ['counts that are not whole numbers', { usage: { prompt_tokens: -1, completion_tokens: 1.5 } }],
    ['an array', []],
  ])('reads nothing from %s', (_case, json) => {
    expect(readUsage(json)).toBeUndefined();
  });

  it("finds a stream's usage event when it is split across chunks, the last report winning", () => {
    const reader = createUsageReader(true, 1);
    const stream =
      'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n' +
      'data: {"usage":{"prompt_tokens":1,"completion_tokens":1}}\n\n' +
      'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]';
    const cut = stream.length - 30;
    reader.push(bytes(stream.slice(0, cut)));
    reader.push(bytes(stream.slice(cut)));
    expect(reader.result()).toEqual({ inputTokens: 3, outputTokens: 2 });
  });

  it('reads a JSON answer whole, from every chunk', () => {
    const reader = createUsageReader(false, 1024);
    reader.push(bytes('{"usage":{"prompt_'));
    reader.push(bytes('tokens":7,"completion_tokens":8}}'));
    expect(reader.result()).toEqual({ inputTokens: 7, outputTokens: 8 });
  });

  it('reads nothing from a JSON answer over the cap', () => {
    const answer = '{"usage":{"prompt_tokens":7,"completion_tokens":8}}';
    const reader = createUsageReader(false, answer.length - 1);
    reader.push(bytes(answer));
    expect(reader.result()).toBeUndefined();
  });
});
