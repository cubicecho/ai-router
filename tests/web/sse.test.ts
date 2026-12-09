import { readFrames } from '../../web/lib/sse.ts';

describe('readFrames', () => {
  it('splits whole frames, keeps the unfinished rest, and skips comments', () => {
    const read = readFrames(': ping\n\nevent: next\ndata: {"a":\ndata: 1}\n\nevent: next\r\ndata: {"b"');
    expect(read.frames).toEqual([{ event: 'next', data: '{"a":\n1}' }]);
    expect(read.rest).toBe('event: next\ndata: {"b"');
  });

  it('calls a frame with no event a message', () => {
    expect(readFrames('data: x\n\n').frames).toEqual([{ event: 'message', data: 'x' }]);
  });
});
