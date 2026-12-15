import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database.module.js';
import { ProfileRequiredGuard } from './profile-required.guard.js';
import { SupabaseAuthGuard } from './supabase-auth.guard.js';
import { SupabaseTokenVerifier } from './supabase-token-verifier.js';

@Module({
  imports: [DatabaseModule],
  providers: [SupabaseAuthGuard, ProfileRequiredGuard, SupabaseTokenVerifier],
  exports: [SupabaseAuthGuard, ProfileRequiredGuard, SupabaseTokenVerifier],
})
export class AuthModule {}
