import type { PipeTransform } from '@nestjs/common';
import { AppException } from '../app.exception.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * An id that is not a UUID cannot name a record, so it is answered exactly like
 * an id that does not exist: 404, with no hint about the id format.
 */
export class UuidParamPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!UUID.test(value)) throw AppException.notFound();
    return value.toLowerCase();
  }
}
