import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { raw } from 'express';
import helmet from 'helmet';
import compression = require('compression');
import cookieParser = require('cookie-parser');
import { ErrorReportingFilter } from './common/filters/error-reporting.filter';
import { ErrorEventsService } from './modules/error-events/error-events.service';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from './modules/copy-care/copy-photos';
import { slowRequestLogger } from './common/slow-request.logger';

export const SWAGGER_PATH = 'api/docs';

/**
 * HTTP-level configuration shared by main.ts and the HTTP integration tests,
 * so the tests run against the same middleware as the real server.
 */
export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService);
  const prefix = configService.get<string>('API_PREFIX', '/api/v1');
  const corsOrigin = configService.get<string>('CORS_ORIGIN', 'http://localhost:5173');

  // Behind a reverse proxy (nginx, a load balancer) req.ip is the proxy's
  // address unless Express is told to trust it. Rate limits key on req.ip.
  const trustProxy = configService.get<string>('TRUST_PROXY');
  if (trustProxy) {
    const value = /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy;
    app.getHttpAdapter().getInstance().set('trust proxy', value);
  }

  app.setGlobalPrefix(prefix.replace(/^\//, ''));

  // Security headers. The API serves JSON, so the default (strict) CSP is fine;
  // Swagger UI needs inline styles/scripts and gets a relaxed policy.
  const apiHelmet = helmet({ crossOriginResourcePolicy: { policy: 'same-site' } });
  const docsHelmet = helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } });
  app.use((req: any, res: any, next: any) =>
    (req.path.startsWith(`/${SWAGGER_PATH}`) ? docsHelmet : apiHelmet)(req, res, next),
  );

  // Log slow requests (set SLOW_REQUEST_MS=0 to turn off).
  const slowMs = Number(configService.get<string>('SLOW_REQUEST_MS', '500'));
  if (slowMs > 0) app.use(slowRequestLogger(slowMs));

  // Gzip JSON responses (lists of loans, copies and audit logs compress ~5-10x).
  app.use(compression({ threshold: 1024 }));

  app.use(cookieParser());

  // Photos are sent as they are, not as JSON.
  app.use(raw({ type: PHOTO_TYPES, limit: MAX_PHOTO_BYTES }));

  app.enableCors({
    origin: corsOrigin,
    credentials: true,
  });

  // Every 5xx is recorded in error monitoring; a slow or unreachable database still
  // answers 503 with a plain message instead of a generic 500.
  let errorEvents: ErrorEventsService | undefined;
  try {
    errorEvents = app.get(ErrorEventsService, { strict: false });
  } catch {
    errorEvents = undefined; // apps built without the module (some tests) just don't record
  }
  app.useGlobalFilters(new ErrorReportingFilter(app.get(HttpAdapterHost).httpAdapter, errorEvents));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
}
