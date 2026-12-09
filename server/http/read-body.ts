import { HttpStatus } from '@cubicecho/server-kit/http';
import type { Request, Response } from 'express';
import type { z } from 'zod';

/**
 * Reads a request's body with a schema, answering 400 when it doesn't fit.
 *
 * @param schema - The schema.
 * @param request - The request.
 * @param response - Where a refusal goes.
 * @returns The body, or undefined once it has answered 400.
 */
export function readBody<Schema extends z.ZodType>(
  schema: Schema,
  request: Request,
  response: Response,
): z.infer<Schema> | undefined {
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    response.status(HttpStatus.BadRequest).json({ error: parsed.error.message });
    return undefined;
  }
  return parsed.data;
}
