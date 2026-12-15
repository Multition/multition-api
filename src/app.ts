import 'reflect-metadata';

import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, type NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import { AppModule } from './app.module.js';
import { env } from './config/env.js';
import { ApiExceptionFilter } from './http/api-exception.filter.js';
import { createApiValidationPipe } from './http/api-validation.pipe.js';
import { logger } from './lib/logger.js';
import { createOpenApi } from './openapi.js';

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter());
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(pinoHttp({
    logger,
    genReqId: (_request, response) => {
      const requestId = randomUUID();
      response.setHeader('X-Request-ID', requestId);
      return requestId;
    },
    serializers: {
      req: (request) => ({ id: request.id, method: request.method, path: request.url?.split('?')[0] }),
      res: (response) => ({ statusCode: response.statusCode }),
    },
  }));
  app.use('/v1', (_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    exposedHeaders: ['X-Request-ID'],
  });
  app.useGlobalFilters(new ApiExceptionFilter(app.getHttpAdapter()));
  app.useGlobalPipes(createApiValidationPipe());
  SwaggerModule.setup('api-docs', app, () => createOpenApi(app));
  return app;
}
