import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cookieParser = require('cookie-parser');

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

  app.use(cookieParser());

  app.enableCors({
    origin: corsOrigin,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
}
