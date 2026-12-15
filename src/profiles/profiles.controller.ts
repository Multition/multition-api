import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiDefaultResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';

import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { problemSchema } from '../http/problem.schema.js';
import { meSchema } from './me.schema.js';
import { ProfilesService, type Me } from './profiles.service.js';

@ApiTags('Profiles')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard)
@Controller('v1/me')
export class ProfilesController {
  constructor(@Inject(ProfilesService) private readonly profiles: ProfilesService) {}

  @Get()
  @ApiOperation({ operationId: 'getMe', summary: 'Get the signed-in account and onboarding state' })
  @ApiOkResponse({ description: 'Current account, profile and current CV metadata.', schema: meSchema })
  @ApiUnauthorizedResponse({
    description: 'A valid Supabase access token is required.',
    headers: { 'WWW-Authenticate': { schema: { type: 'string' }, example: 'Bearer' } },
    content: { 'application/problem+json': { schema: problemSchema } },
  })
  @ApiDefaultResponse({
    description: 'Unexpected server or dependency error.',
    content: { 'application/problem+json': { schema: problemSchema } },
  })
  getMe(@Req() request: AuthenticatedRequest): Promise<Me> {
    return this.profiles.getMe(request.auth);
  }
}
