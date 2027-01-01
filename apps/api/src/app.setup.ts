import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { SPREADSHEET_TYPE } from '@hi/contracts';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { requestLogMiddleware } from './common/middleware/request-log.middleware.js';
import { AppConfig } from './config/app-config.js';
import { UPLOAD_TYPES } from './modules/files/files.service.js';
import { REFRESH_COOKIE } from './modules/auth/auth.controller.js';

export const API_PREFIX = 'api/v1';

/** Everything applied to the HTTP app besides its modules. Shared by main.ts and the API tests. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(AppConfig);

  app.setGlobalPrefix(API_PREFIX);
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  // Uploads arrive as the file itself in the request body, not as a form.
  app.useBodyParser('raw', { type: [...UPLOAD_TYPES, SPREADSHEET_TYPE], limit: config.maxUploadBytes });

  app.use(requestIdMiddleware);
  if (config.requestLog) app.use(requestLogMiddleware);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: config.webOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'Idempotency-Key', 'X-Client-Id'],
    exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
    maxAge: 600,
  });
  app.enableShutdownHooks();

  if (config.swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Home Inspection Management API')
        .setDescription('REST API for Super Admin, Admin and Engineer applications.')
        .setVersion('0.1.0')
        .addBearerAuth()
        .addCookieAuth(REFRESH_COOKIE)
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }
}
