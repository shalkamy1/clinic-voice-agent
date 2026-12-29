import 'reflect-metadata';
import type { LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import type { Clock } from './clock';
import type { Config } from './config';
import { ErrorFilter } from './error.filter';

export async function createApp(
  config: Config,
  options: { clock?: Clock; logger?: LogLevel[] } = {},
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(config, options.clock), {
    bodyParser: false,
    logger: options.logger ?? ['fatal', 'error', 'warn', 'log'],
  });
  app.disable('x-powered-by');
  app.disable('etag');
  app.use((_request: Request, response: Response, next: NextFunction) => {
    // Answers hold patients' data and change all the time.
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useBodyParser('json', { limit: '4mb' });
  app.setGlobalPrefix('v1');
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  return app;
}
