import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { AbstractHttpAdapter } from '@nestjs/core';
import { DatabaseUnavailableFilter, classifyDatabaseError } from './database-unavailable.filter';
import { API_RELEASE, ErrorEventsService } from '../../modules/error-events/error-events.service';

/** The status the response will get: HttpExceptions say so; a database outage is a 503; anything else a 500. */
export function responseStatus(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  if (classifyDatabaseError(exception)) return 503;
  return 500;
}

/**
 * Records every 5xx in error monitoring, then answers exactly as before
 * (database outages still become a plain 503). 4xx responses are normal
 * traffic (bad input, no access) and are not recorded.
 */
@Catch()
export class ErrorReportingFilter extends DatabaseUnavailableFilter {
  constructor(
    httpAdapter: AbstractHttpAdapter,
    private readonly errorEvents?: ErrorEventsService,
  ) {
    super(httpAdapter);
  }

  catch(exception: unknown, host: ArgumentsHost) {
    const status = responseStatus(exception);
    if (status >= 500 && this.errorEvents && host.getType() === 'http') {
      const req = host.switchToHttp().getRequest();
      const err = exception as Error;
      // The route pattern (/organizations/:orgId/...), never the URL with ids or a query string.
      const pattern: string | undefined = req.route?.path;
      this.errorEvents.record({
        source: 'API',
        name: err?.name || 'Error',
        message: err?.message || String(exception),
        stack: err?.stack,
        route: pattern ? `${req.method} ${pattern}` : req.method,
        statusCode: status,
        release: API_RELEASE,
        organizationId: req.params?.orgId,
        libraryId: req.params?.libraryId,
      });
    }
    return super.catch(exception, host);
  }
}
