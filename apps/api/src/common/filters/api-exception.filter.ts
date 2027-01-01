import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { ERROR_CODES, type ApiErrorBody, type ErrorCode } from '@hi/contracts';
import type { Response } from 'express';
import { AppException } from '../app.exception.js';
import type { AppRequest } from '../request.types.js';

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ERROR_CODES.VALIDATION_FAILED,
  [HttpStatus.UNAUTHORIZED]: ERROR_CODES.UNAUTHENTICATED,
  [HttpStatus.FORBIDDEN]: ERROR_CODES.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ERROR_CODES.NOT_FOUND,
  [HttpStatus.CONFLICT]: ERROR_CODES.CONFLICT,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ERROR_CODES.VALIDATION_FAILED,
  [HttpStatus.TOO_MANY_REQUESTS]: ERROR_CODES.RATE_LIMITED,
};

/** Turns every thrown error into the one error envelope the API promises. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<AppRequest>();
    const response = http.getResponse<Response>();
    const requestId = request.requestId;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ApiErrorBody = {
      code: ERROR_CODES.INTERNAL_ERROR,
      message: 'Something went wrong on our side. Try again.',
    };

    if (exception instanceof AppException) {
      status = exception.getStatus();
      body = { code: exception.code, message: exception.message, details: exception.details };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      body = {
        code: STATUS_TO_CODE[status] ?? ERROR_CODES.INTERNAL_ERROR,
        message:
          status === HttpStatus.TOO_MANY_REQUESTS
            ? 'Too many attempts. Wait a minute and try again.'
            : exception.message,
      };
    }

    // The body parser reports an upload over the limit as a plain error carrying its own status.
    if (!(exception instanceof HttpException) && (exception as { type?: string } | null)?.type === 'entity.too.large') {
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      body = { code: ERROR_CODES.VALIDATION_FAILED, message: 'That file is too large to upload.' };
    }

    if (status >= 500) {
      // The stack goes to the log, never to the client.
      this.logger.error(
        `${request.method} ${request.originalUrl} failed [${requestId}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    response.status(status).json({ ...body, requestId });
  }
}
