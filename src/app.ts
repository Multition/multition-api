import 'reflect-metadata';

import {
  Catch,
  NotFoundException,
  ValidationPipe,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, type NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';

import { AppModule } from './app.module.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { createOpenApi } from './openapi.js';

@Catch(NotFoundException)
class NotFoundFilter implements ExceptionFilter {
  catch(exception: NotFoundException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>().status(404);
    if (exception.message.startsWith('Cannot ')) {
      response.json({ error: 'NOT_FOUND', message: 'Route not found.' });
      return;
    }
    response.json(exception.getResponse());
  }
}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter());
  app.disable('x-powered-by');
  app.use(helmet());
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    exposedHeaders: ['X-Request-ID'],
  });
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
  app.useGlobalFilters(new NotFoundFilter());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  SwaggerModule.setup('api-docs', app, () => createOpenApi(app));
  return app;
}
