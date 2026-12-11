import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { BaseWsExceptionFilter } from '@nestjs/websockets';

/** Postgres errors caused by the request's input rather than by a server fault. */
const CLIENT_ERRORS: Record<string, () => HttpException> = {
  '22001': () => new BadRequestException('A value is too long'),
  '22003': () => new BadRequestException('A number is out of range'),
  '22007': () => new BadRequestException('Invalid date'),
  '22008': () => new BadRequestException('Invalid date'),
  // Text Postgres can't store, such as a null character.
  '22021': () => new BadRequestException('Invalid characters in the text'),
  '22P02': () => new BadRequestException('Invalid value'),
  '23502': () => new BadRequestException('A required value is missing'),
  '23503': () =>
    new ConflictException(
      'This refers to something that does not exist or is still in use',
    ),
  '23505': () => new ConflictException('This already exists'),
};

export function postgresCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const cause = 'cause' in error ? error.cause : undefined;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    typeof cause.code === 'string'
  ) {
    return cause.code;
  }
  return 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

/**
 * Turns database errors caused by bad input (out-of-range numbers, invalid values, duplicates)
 * into 4xx responses. Everything else is handled as usual.
 */
@Catch()
export class DatabaseExceptionFilter extends BaseExceptionFilter {
  private readonly wsFilter = new BaseWsExceptionFilter();

  catch(exception: unknown, host: ArgumentsHost) {
    const code = postgresCode(exception);
    const mapped =
      code && !(exception instanceof HttpException)
        ? CLIENT_ERRORS[code]?.()
        : undefined;
    if (host.getType() === 'ws') {
      return this.wsFilter.catch(mapped ?? exception, host);
    }
    return super.catch(mapped ?? exception, host);
  }
}
