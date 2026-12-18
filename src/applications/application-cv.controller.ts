import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { ApiProblems, ApiUuidPath } from '../messaging/swagger.js';
import { cvDownloadLinkSchema, cvSharingSchema } from '../profiles/cv.schema.js';
import { ApplicationCvSharingDto } from './application-cv.dto.js';
import { ApplicationCvService } from './application-cv.service.js';
import { applicationSchema } from './application.schema.js';

@ApiTags('CV', 'Applications')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/applications')
export class ApplicationCvController {
  constructor(@Inject(ApplicationCvService) private readonly cv: ApplicationCvService) {}

  @Put(':applicationId/cv-sharing')
  @ApiOperation({
    operationId: 'setApplicationCvSharing',
    summary: 'Share the current CV or revoke consent for a pending application',
  })
  @ApiUuidPath('applicationId')
  @ApiBody({ schema: cvSharingSchema })
  @ApiOkResponse({
    description: 'Application with current sharing state.',
    schema: applicationSchema,
  })
  @ApiProblems(400, 403, 404, 409, 422)
  async setSharing(
    @Req() request: AuthenticatedRequest,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() body: unknown,
  ) {
    const input: ApplicationCvSharingDto = await createApiValidationPipe().transform(body, {
      type: 'body',
      metatype: ApplicationCvSharingDto,
    });
    return this.cv.setSharing(request.auth.userId, applicationId.toLowerCase(), input.cvId);
  }

  @Post(':applicationId/cv-download-link')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'createApplicationCvDownloadLink',
    summary: 'Issue a short-lived CV link after checking current access',
  })
  @ApiUuidPath('applicationId')
  @ApiOkResponse({
    description: 'Signed GET URL valid for at most 120 seconds.',
    schema: cvDownloadLinkSchema,
  })
  @ApiProblems(400, 403, 404)
  createDownloadLink(
    @Req() request: AuthenticatedRequest,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.cv.createDownloadLink(request.auth.userId, applicationId.toLowerCase());
  }
}
