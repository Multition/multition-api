import { Inject, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';
import { errors } from 'jose';

import { ApiProblem } from '../http/api-problem.js';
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
          logger.warn({ requestId: request.id }, 'Supabase JWT verification unavailable');
          throw new ApiProblem({
            title: 'Authentication unavailable',
            status: 503,
            code: 'SERVICE_UNAVAILABLE',
            detail: 'Token verification is temporarily unavailable. Try again later.',
          });
        }
      }
    }

    response.setHeader('WWW-Authenticate', token ? 'Bearer error="invalid_token"' : 'Bearer');
    throw new UnauthorizedException();
  }
}
