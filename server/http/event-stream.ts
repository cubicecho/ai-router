import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Response } from 'express';

/** The heartbeat an open stream gets: an SSE comment, which a reader takes as a sign of life. */
const HEARTBEAT = ': ping\n\n';

/**
 * Answers a request with an SSE stream that gets a heartbeat until it closes.
 *
 * @param response - The response.
 * @param heartbeatMs - How often the heartbeat comes.
 */
export function openEventStream(response: Response, heartbeatMs: number): void {
  response.writeHead(HttpStatus.Ok, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    // A proxy that buffers would hold the events back.
    'x-accel-buffering': 'no',
  });
  response.write(': open\n\n');
  const heartbeat = setInterval(() => response.write(HEARTBEAT), heartbeatMs);
  response.on('close', () => clearInterval(heartbeat));
}
