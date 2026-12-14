import { Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';

import { env } from '../config/env.js';

export interface AuthenticatedUser {
  userId: string;
  canModerateCompetitions: boolean;
}

const subject = z.uuid();

@Injectable()
export class SupabaseTokenVerifier {
  private readonly issuer = env.SUPABASE_URL && `${env.SUPABASE_URL}/auth/v1`;
  private readonly jwks = this.issuer && createRemoteJWKSet(
    new URL(`${this.issuer}/.well-known/jwks.json`),
    { timeoutDuration: 3000 },
  );
  private readonly adminUserIds = new Set(env.ADMIN_USER_IDS);

  async verify(token: string): Promise<AuthenticatedUser | null> {
    if (!this.issuer || !this.jwks) throw new Error('Supabase Auth is not configured');

    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: this.issuer,
      audience: 'authenticated',
      algorithms: ['ES256', 'RS256'],
      requiredClaims: ['exp', 'sub'],
    });
    const userId = subject.safeParse(payload.sub);
    if (!userId.success || payload.role !== 'authenticated' || payload.is_anonymous === true) {
      return null;
    }

    return {
      userId: userId.data,
      canModerateCompetitions: this.adminUserIds.has(userId.data),
    };
  }
}
