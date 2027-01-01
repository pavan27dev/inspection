import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from '../request.types.js';

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Gives every request an id that appears in the response header, error bodies and logs. */
export function requestIdMiddleware(request: AppRequest, response: Response, next: NextFunction): void {
  const incoming = request.header('x-request-id');
  request.requestId = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  response.setHeader('x-request-id', request.requestId);
  next();
}
