import { Module } from '@nestjs/common';

import { SupabaseAuthGuard } from './supabase-auth.guard.js';
import { SupabaseTokenVerifier } from './supabase-token-verifier.js';

@Module({
  providers: [SupabaseAuthGuard, SupabaseTokenVerifier],
  exports: [SupabaseAuthGuard, SupabaseTokenVerifier],
})
export class AuthModule {}
