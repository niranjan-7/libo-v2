import { ArgumentsHost, Catch, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/** Postgres / node-postgres failures that mean "the database is slow or unreachable", not "your request is wrong". */
export function classifyDatabaseError(error: unknown): 'timeout' | 'unavailable' | null {
  const err = error as { code?: string; message?: string; driverError?: { code?: string; message?: string } };
  const code = err?.driverError?.code ?? err?.code;
  const message = `${err?.message ?? ''} ${err?.driverError?.message ?? ''}`;
  // 57014 query_canceled (statement_timeout); node-postgres query_timeout.
  if (code === '57014' || /Query read timeout/i.test(message)) return 'timeout';
  // No free connection in time, server gone, or connection refused / reset.
  if (
    /timeout exceeded when trying to connect|Connection terminated|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(message) ||
    code === '57P01' || // admin_shutdown
    code === '57P03' || // cannot_connect_now
    code === '53300' // too_many_connections
  ) {
    return 'unavailable';
  }
  return null;
}

/**
 * Turns database slowness/outages into a 503 with a plain message (and Retry-After),
 * which the web app treats as retryable. Everything else is handled as before.
 */
@Catch()
export class DatabaseUnavailableFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('Database');

  catch(exception: unknown, host: ArgumentsHost) {
    const kind = classifyDatabaseError(exception);
    if (!kind || host.getType() !== 'http') return super.catch(exception, host);

    const req = host.switchToHttp().getRequest();
    const res = host.switchToHttp().getResponse();
    this.logger.warn(`${req.method} ${req.originalUrl ?? req.url}: database ${kind} (${(exception as Error)?.message})`);
    res
      .status(HttpStatus.SERVICE_UNAVAILABLE)
      .setHeader('Retry-After', '5')
      .json({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        error: 'Service Unavailable',
        message:
          kind === 'timeout'
            ? 'The database is taking too long to respond. Please try again in a moment.'
            : 'The database is temporarily unavailable. Please try again in a moment.',
      });
  }
}
