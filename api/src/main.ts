import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { config } from './common/config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['log', 'warn', 'error'] });
  app.set('trust proxy', 1); // behind nginx; req.ip is the client address
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false })); // CSP is set by nginx for the SPA
  app.use(cookieParser());
  app.use('/api/integration', express.json({ limit: '5mb' })); // ERP stock feed: up to 5000 rows
  app.useBodyParser('json', { limit: '100kb' });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  await app.listen(config.PORT, '0.0.0.0');
  new Logger('Bootstrap').log(`API listening on :${config.PORT} (${config.NODE_ENV})`);
  if (config.ADMIN_OPEN) new Logger('Bootstrap').warn('ADMIN_OPEN=true: the admin panel is reachable from any network. Set it back to false when done.');
}
bootstrap();
