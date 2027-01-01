import { HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type ApiErrorBody, type ErrorCode } from '@hi/contracts';

/** An error with a stable machine-readable code. The exception filter serialises it. */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    status: HttpStatus,
    message: string,
    readonly details?: ApiErrorBody['details'],
  ) {
    super(message, status);
  }

  static validation(details: NonNullable<ApiErrorBody['details']>): AppException {
    return new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Some fields are missing or invalid',
      details,
    );
  }

  static unauthenticated(message = 'Sign in to continue'): AppException {
    return new AppException(ERROR_CODES.UNAUTHENTICATED, HttpStatus.UNAUTHORIZED, message);
  }

  static sessionExpired(): AppException {
    return new AppException(
      ERROR_CODES.SESSION_EXPIRED,
      HttpStatus.UNAUTHORIZED,
      'Your session has ended. Sign in again.',
    );
  }

  static refreshSuperseded(): AppException {
    return new AppException(
      ERROR_CODES.REFRESH_SUPERSEDED,
      HttpStatus.CONFLICT,
      'This session was just refreshed by another request. Try again.',
    );
  }

  static forbidden(message = 'You do not have access to this'): AppException {
    return new AppException(ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN, message);
  }

  static passwordChangeRequired(): AppException {
    return new AppException(
      ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
      HttpStatus.FORBIDDEN,
      'Set your own password before continuing.',
    );
  }

  static conflict(message: string, details?: ApiErrorBody['details']): AppException {
    return new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, message, details);
  }

  static unavailable(message: string): AppException {
    return new AppException(ERROR_CODES.SERVICE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, message);
  }

  static notFound(message = 'Not found'): AppException {
    return new AppException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND, message);
  }
}
