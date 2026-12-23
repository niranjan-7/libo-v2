import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp, SWAGGER_PATH } from './app.setup';
import { validateEnvironment } from './config/env.validation';
import { migrateEverything } from './database/migrate';
import { loadEnvFile } from './database/servers';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const env = loadEnvFile();
  if (env.MIGRATE_ON_START === 'true') {
    validateEnvironment(env);
    const { controlPlane, tenants } = await migrateEverything(env);
    const failed = tenants.filter((t) => t.status === 'failed');
    logger.log(`Databases up to date: ${controlPlane.length} control-plane migration(s) applied, ${tenants.length - failed.length} organization(s) ready`);
    for (const { databaseName, error } of failed) logger.error(`${databaseName} could not be upgraded; its organization answers 503 until it is: ${error}`);
  }
  const app = await NestFactory.create(AppModule);

  configureApp(app);

  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT', 3000);
  const prefix = configService.get<string>('API_PREFIX', '/api/v1');

  // Swagger OpenAPI Documentation
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Library Platform API')
    .setDescription(
      'Multi-tenant Library Platform API Documentation & Interactive Swagger Explorer.\n\n' +
      'Supports isolated tenant databases, social reading layer, 2D floor plans, circulation heatmaps, fine management, and wallet balance operations.',
    )
    .setVersion('2.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        description: 'Provide your JWT authorization token (obtained via POST /api/v1/auth/login)',
        in: 'header',
      },
      'bearer',
    )
    .addApiKey(
      {
        type: 'apiKey',
        name: 'x-organization-id',
        in: 'header',
        description: 'Multi-tenant Header: Active Organization ID',
      },
      'x-organization-id',
    )
    .addApiKey(
      {
        type: 'apiKey',
        name: 'x-library-id',
        in: 'header',
        description: 'Multi-tenant Header: Active Library ID',
      },
      'x-library-id',
    )
    .addTag('Auth', 'Authentication, user registration, login, and profile operations')
    .addTag('Organizations', 'Tenant organization lifecycle, memberships, and staff invitations')
    .addTag('Libraries', 'Library branches, access management, and global directory discovery')
    .addTag('Catalog', 'Book works, published editions, ISBN lookup, and physical copies')
    .addTag('Circulation', 'Circulation desk, borrowing, holds, active loans, and renewal')
    .addTag('Floor Plans', '2D floor plans, spatial racks, versioning, and circulation heatmaps')
    .addTag('Wallet', 'Digital wallet balances and simulated top-up transactions')
    .addTag('Fines', 'Overdue fines calculation, assessment, waiving, and settlement')
    .addTag('Community', 'Social reviews, ratings, comments, and book collections')
    .addTag('Notifications', 'In-app reader and staff notification delivery')
    .addTag('Audit', 'Immutable multi-tenant audit logs and event tracing')
    .addTag('Health', 'System diagnostics, database connectivity, and uptime telemetry')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(SWAGGER_PATH, app, document, {
    customSiteTitle: 'Libo Platform API Swagger',
    swaggerOptions: {
      persistAuthorization: true,
      displayRequestDuration: true,
      filter: true,
    },
  });

  await app.listen(port);
  logger.log(`Library Platform API running on: http://localhost:${port}/${prefix.replace(/^\//, '')}`);
  logger.log(`Swagger documentation available at: http://localhost:${port}/api/docs`);
  logger.log(`Health endpoint available at: http://localhost:${port}/${prefix.replace(/^\//, '')}/health`);
}

bootstrap().catch((err) => {
  console.error('Fatal error during API bootstrap:', err);
  process.exit(1);
});
