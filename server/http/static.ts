import { createStaticHandler, HttpStatus, type StaticHandler } from '@cubicecho/server-kit/http';
import { WORKERS_PATH } from '../runner/protocol.ts';

/** Paths that belong to the router's endpoints, which never fall back to the UI's page, served yet or not. */
const API_PREFIXES = [
  '/graphql',
  '/healthz',
  '/v1',
  '/mcp',
  '/runs',
  WORKERS_PATH,
  '/api',
  '/sso',
  '/oauth',
  '/.well-known',
];

/**
 * Whether a path belongs to one of the router's endpoints.
 *
 * @param pathname - The decoded path.
 * @returns true for the prefix itself or anything under it.
 */
export function isApiPath(pathname: string): boolean {
  return API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Reads a request's path.
 *
 * @param url - The request's URL.
 * @returns The decoded path, or null when its escapes are malformed, which server-kit's handler refuses.
 */
function decodedPathname(url: string | undefined): string | null {
  try {
    return decodeURIComponent(new URL(url ?? '/', 'http://host').pathname);
  } catch {
    return null;
  }
}

/**
 * Serves the built UI next to /graphql, so one container is the whole deployment.
 *
 * @param root - The directory holding the built UI.
 * @returns The handler: server-kit's, but a path under one of the router's own endpoints is a 404, never the UI's page.
 */
export function createUiHandler(root: string): StaticHandler {
  const serveStatic = createStaticHandler(root);
  return (request, response) => {
    const pathname = decodedPathname(request.url);
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (isRead && pathname !== null && isApiPath(pathname)) {
      response.writeHead(HttpStatus.NotFound).end();
      return;
    }
    serveStatic(request, response);
  };
}
