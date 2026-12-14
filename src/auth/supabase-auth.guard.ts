import { randomUUID } from 'node:crypto';

import { HttpException, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';
import { errors } from 'jose';

import { logger } from '../lib/logger.js';
import { SupabaseTokenVerifier, type AuthenticatedUser } from './supabase-token-verifier.js';

export type AuthenticatedRequest = Request & { auth: AuthenticatedUser };

const invalidTokenCodes = new Set([
  'ERR_JWT_EXPIRED',
  'ERR_JWT_CLAIM_VALIDATION_FAILED',
  'ERR_JWT_INVALID',
  'ERR_JWS_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
  'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JWKS_NO_MATCHING_KEY',
]);

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  constructor(@Inject(SupabaseTokenVerifier) private readonly verifier: SupabaseTokenVerifier) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { auth?: AuthenticatedUser }>();
    const response = http.getResponse<Response>();
    const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.authorization ?? '')?.[1];

    response.setHeader('Cache-Control', 'no-store');
    if (token) {
      try {
        const user = await this.verifier.verify(token);
        if (user) {
          request.auth = user;
          return true;
        }
      } catch (error) {
        if (!(error instanceof errors.JOSEError && invalidTokenCodes.has(error.code))) {
          const requestId = String(request.id ?? randomUUID());
          logger.warn({ requestId }, 'Supabase JWT verification unavailable');
          response.type('application/problem+json');
          throw new HttpException({
            type: 'urn:multition:problem:service-unavailable',
            title: 'Authentication unavailable',
            status: 503,
            code: 'SERVICE_UNAVAILABLE',
            detail: 'Token verification is temporarily unavailable. Try again later.',
            requestId,
          }, 503);
        }
      }
    }

    response.setHeader('WWW-Authenticate', token ? 'Bearer error="invalid_token"' : 'Bearer');
    response.type('application/problem+json');
    throw new HttpException({
      type: 'urn:multition:problem:unauthenticated',
      title: 'Authentication required',
      status: 401,
      code: 'UNAUTHENTICATED',
      detail: 'A valid Multition access token is required.',
      requestId: String(request.id ?? randomUUID()),
    }, 401);
  }
}
