import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiDefaultResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { problemSchema } from '../http/problem.schema.js';
import { meSchema } from './me.schema.js';
import { ProfileInputDto } from './profile-input.dto.js';
import { profileInputSchema, profileSchema } from './profile.schema.js';
import { ProfilesService, type Me } from './profiles.service.js';

const problemContent = { 'application/problem+json': { schema: problemSchema } };

@ApiTags('Profiles')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard)
@Controller('v1')
export class ProfilesController {
  constructor(@Inject(ProfilesService) private readonly profiles: ProfilesService) {}

  @Get('me')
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

  @Put('me/profile')
  @ApiOperation({
    operationId: 'saveMyProfile',
    summary: 'Complete onboarding or replace the editable profile',
    description: 'Supply every editable field. Use null or empty lists for optional content.',
  })
  @ApiBody({ schema: profileInputSchema })
  @ApiCreatedResponse({ description: 'First profile saved.', schema: profileSchema })
  @ApiOkResponse({ description: 'Profile updated.', schema: profileSchema })
  @ApiBadRequestResponse({ description: 'Invalid request body.', content: problemContent })
  @ApiUnauthorizedResponse({
    description: 'A valid access token is required.',
    content: problemContent,
  })
  @ApiUnprocessableEntityResponse({
    description: 'Invalid profile fields.',
    content: problemContent,
  })
  @ApiDefaultResponse({
    description: 'Unexpected server or dependency error.',
    content: problemContent,
  })
  async saveProfile(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input: ProfileInputDto = await createApiValidationPipe().transform(body, {
      type: 'body',
      metatype: ProfileInputDto,
    });
    const result = await this.profiles.saveProfile(request.auth.userId, input);
    response.status(result.status);
    return result.body;
  }

  @Get('profiles/:userId')
  @UseGuards(ProfileRequiredGuard)
  @ApiOperation({
    operationId: 'getProfile',
    summary: 'View the skills and evidence of a known member',
  })
  @ApiParam({ name: 'userId', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({ description: 'Member profile without private CV data.', schema: profileSchema })
  @ApiBadRequestResponse({ description: 'Invalid member ID.', content: problemContent })
  @ApiUnauthorizedResponse({
    description: 'A valid access token is required.',
    content: problemContent,
  })
  @ApiForbiddenResponse({
    description: 'A completed profile is required.',
    content: problemContent,
  })
  @ApiNotFoundResponse({
    description: 'The member profile does not exist.',
    content: problemContent,
  })
  @ApiDefaultResponse({
    description: 'Unexpected server or dependency error.',
    content: problemContent,
  })
  getProfile(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.profiles.getProfile(userId.toLowerCase());
  }
}
