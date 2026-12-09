// Reading an `/agents` stream as it comes.

/** The `data:` line that ends a stream. */
export const DONE = '[DONE]';

/** A stream being read. */
export interface ReadStream {
  /** Each `data:` line so far: its JSON, or `[DONE]`. */
  lines: unknown[];
  /** Settles once the stream has ended, or broke off. */
  ended: Promise<void>;
}

/**
 * Reads a response's SSE body in the background.
 *
 * @param response - The response, headers received.
 * @returns What it has said so far, and when it ends.
 */
export function readStream(response: Response): ReadStream {
  const lines: unknown[] = [];
  const body = response.body;
  if (body === null) {
    throw new Error('The stream has no body.');
  }
  const ended = (async () => {
    let buffered = '';
    try {
      for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
        buffered += chunk;
        let end = buffered.indexOf('\n\n');
        while (end !== -1) {
          const event = buffered.slice(0, end);
          buffered = buffered.slice(end + 2);
          if (event.startsWith('data: ')) {
            const data = event.slice('data: '.length);
            lines.push(data === DONE ? DONE : JSON.parse(data));
          }
          end = buffered.indexOf('\n\n');
        }
      }
    } catch {
      // Broken off: a hang-up the test made.
    }
  })();
  return { lines, ended };
}
