import { randomUUID } from 'node:crypto';

import { Catch, HttpException, NotFoundException, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';

import { logger } from '../lib/logger.js';
import { ApiProblem, type ProblemDetails } from './api-problem.js';

const defaultProblems: Readonly<Record<number, ProblemDetails | undefined>> = {
  400: { status: 400, code: 'INVALID_REQUEST', title: 'Invalid request', detail: 'Check the URL, body, and headers.' },
  401: { status: 401, code: 'UNAUTHENTICATED', title: 'Authentication required', detail: 'A valid Multition access token is required.' },
  403: { status: 403, code: 'FORBIDDEN', title: 'Forbidden', detail: 'You do not have permission for this operation.' },
  404: { status: 404, code: 'NOT_FOUND', title: 'Not found', detail: 'The requested resource is unavailable.' },
  413: { status: 413, code: 'PAYLOAD_TOO_LARGE', title: 'Payload too large', detail: 'The request exceeds the permitted size.' },
  415: { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', title: 'Unsupported media type', detail: 'Use the media type specified for this operation.' },
  422: { status: 422, code: 'VALIDATION_FAILED', title: 'Validation failed', detail: 'Check the supplied fields.' },
  429: { status: 429, code: 'RATE_LIMITED', title: 'Too many requests', detail: 'Wait before trying again.' },
  503: { status: 503, code: 'SERVICE_UNAVAILABLE', title: 'Service unavailable', detail: 'Try again later.' },
};

const internalProblem: ProblemDetails = {
  status: 500, code: 'INTERNAL_ERROR', title: 'Internal server error',
  detail: 'The request could not be completed.',
};

@Catch()
export class ApiExceptionFilter extends BaseExceptionFilter<unknown> {
  override catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    if (response.headersSent) {
      super.catch(exception, host);
      return;
    }

    if (!/^\/v1(?:\/|$)/i.test(request.path)) {
      if (exception instanceof NotFoundException && exception.message.startsWith('Cannot ')) {
        response.status(404).json({ error: 'NOT_FOUND', message: 'Route not found.' });
        return;
      }
      super.catch(exception, host);
      return;
    }

    const status = exception instanceof HttpException
      ? exception.getStatus()
      : this.isHttpError(exception) ? exception.statusCode : 500;
    const problem = exception instanceof ApiProblem
      ? exception.problem
      : defaultProblems[status] ?? internalProblem;
    const requestId = String(request.id ?? randomUUID());

    if (problem === internalProblem) {
      logger.error({ requestId, errorName: exception instanceof Error ? exception.name : undefined }, 'Unexpected API error');
    }
    if (problem.status === 401 && !response.getHeader('WWW-Authenticate')) {
      response.setHeader('WWW-Authenticate', 'Bearer');
    }
    response.setHeader('X-Request-ID', requestId);
    response.setHeader('Cache-Control', 'no-store');
    response.status(problem.status).type('application/problem+json').json({
      ...problem,
      type: `urn:multition:problem:${problem.code.toLowerCase().replaceAll('_', '-')}`,
      requestId,
    });
  }
}
