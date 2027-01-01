import { Logger } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from '../request.types.js';

const logger = new Logger('Http');

/**
 * One line per finished request: method, path, status, time taken, who asked and the request id.
 * The address is logged without its query string, and bodies are never logged, so search text,
 * passwords and personal details stay out of the log files. Health checks are left out: they
 * arrive every few seconds and say nothing.
 */
export function requestLogMiddleware(request: AppRequest, response: Response, next: NextFunction): void {
  const started = process.hrtime.bigint();
  response.on('finish', () => {
    const path = request.originalUrl.split('?')[0] ?? '';
    if (path.endsWith('/health') || path.endsWith('/health/live')) return;
    const ms = Number(process.hrtime.bigint() - started) / 1_000_000;
    const line = `${request.method} ${path} ${response.statusCode} ${ms.toFixed(0)}ms user=${request.user?.id ?? '-'} ip=${request.ip ?? '-'} id=${request.requestId}`;
    if (response.statusCode >= 500) logger.error(line);
    else if (response.statusCode >= 400) logger.warn(line);
    else logger.log(line);
  });
  next();
}
