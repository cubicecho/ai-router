import { RUNS_PATH } from '../../server/runs/doors.ts';

/** Someone attached to a run's terminal over `GET /runs/:runId/terminal`. */
export interface Attached {
  /** The door's status. */
  status: number;
  /** Every byte the stream carried so far, decoded, in order. */
  text(): string;
  /** Whether the app ended the stream. */
  isEnded(): boolean;
  /** Leaves. */
  close(): void;
}

/**
 * Attaches to a run's terminal and reads its events as they come.
 *
 * @param base - The app's address.
 * @param runId - The run.
 * @returns The attached stream, its headers read.
 */
export async function attach(base: string, runId: string): Promise<Attached> {
  const connection = new AbortController();
  const response = await fetch(`${base}${RUNS_PATH}/${runId}/terminal`, { signal: connection.signal });
  const chunks: Buffer[] = [];
  let isEnded = false;
  const body = response.body;
  if (response.ok && body !== null) {
    void (async () => {
      let buffered = '';
      try {
        for await (const part of body.pipeThrough(new TextDecoderStream())) {
          buffered += part;
          let end = buffered.indexOf('\n\n');
          while (end !== -1) {
            const event = buffered.slice(0, end);
            buffered = buffered.slice(end + 2);
            if (event.startsWith('data: ')) {
              chunks.push(Buffer.from(event.slice('data: '.length), 'base64'));
            }
            end = buffered.indexOf('\n\n');
          }
        }
        isEnded = true;
      } catch {
        // Left on purpose.
      }
    })();
  }
  return {
    status: response.status,
    text: () => Buffer.concat(chunks).toString('utf8'),
    isEnded: () => isEnded,
    close: () => connection.abort(),
  };
}
