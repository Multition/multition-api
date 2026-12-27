import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ApplicationStatus } from '../generated/prisma/enums.js';
import { ApiProblem } from '../http/api-problem.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { hashJsonPayload } from '../idempotency/idempotency.service.js';
import type { JsonValue } from '../lib/canonical-json.js';
import {
  ApiCreatedOrReplayed,
  ApiEnumQuery,
  ApiIdempotencyKey,
  ApiPageQuery,
  ApiProblems,
  ApiUuidPath,
} from '../messaging/swagger.js';
import {
  applicationDecisionSchema,
  applicationPageSchema,
  applicationSchema,
  submitApplicationSchema,
} from './application.schema.js';
import { ApplicationSubmissionService } from './application-submission.service.js';
import { ApplicationResolutionService } from './application-resolution.service.js';
import { ApplicationsService } from './applications.service.js';
import { ApplicationDecisionDto, ApplicationQueryDto, SubmitApplicationDto } from './dto.js';

@ApiTags('Applications')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1')
export class ApplicationsController {
  constructor(
    @Inject(ApplicationsService) private readonly applications: ApplicationsService,
    @Inject(ApplicationSubmissionService)
    private readonly submissions: ApplicationSubmissionService,
    @Inject(ApplicationResolutionService)
    private readonly resolutions: ApplicationResolutionService,
  ) {}

  @Post('recruitment-posts/:postId/applications')
  @ApiOperation({
    operationId: 'submitApplication',
    description: 'After withdrawal, use a new idempotency key to create a separate application. Rejected applications still block resubmission.',
    summary: 'Apply to the post with optional text and explicit CV consent',
  })
  @ApiUuidPath('postId')
  @ApiIdempotencyKey()
  @ApiBody({ schema: submitApplicationSchema })
  @ApiCreatedOrReplayed(applicationSchema, 'Application submitted.', {
    Location: {
      description: 'URI of the newly submitted application.',
      schema: { type: 'string', format: 'uri-reference' },
    },
  })
  @ApiProblems(400, 403, 404, 409, 422)
  async submit(
    @Req() request: AuthenticatedRequest,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Headers('Idempotency-Key') key: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ApiProblem({
        status: 422,
        code: 'VALIDATION_FAILED',
        title: 'Validation failed',
        detail: 'Supply a JSON object, including an empty object when there is no note or CV.',
        errors: [{ field: 'body', message: 'Supply a JSON object.' }],
      });
    }
    const input: SubmitApplicationDto = await createApiValidationPipe().transform(body, {
      type: 'body',
      metatype: SubmitApplicationDto,
    });
    const result = await this.submissions.submit(
      request.auth.userId,
      postId.toLowerCase(),
      key,
      input,
      hashJsonPayload(body as JsonValue),
    );
    response.status(result.status);
    if (result.status === 201) {
      response.location(`/v1/applications/${result.body.id}`);
    }
    return result.body;
  }

  @Get('recruitment-posts/:postId/applications')
  @ApiOperation({
    operationId: 'listPostApplications',
    summary: 'Review applications received on a recruitment post',
    description:
      'Current captain only. Newest submissions first, then ID descending. Status filters use effective expiration.',
  })
  @ApiUuidPath('postId')
  @ApiEnumQuery('status', Object.values(ApplicationStatus))
  @ApiPageQuery()
  @ApiOkResponse({
    description: 'Page of applications visible to the captain.',
    schema: applicationPageSchema,
  })
  @ApiProblems(400, 403, 404, 422)
  async listPost(
    @Req() request: AuthenticatedRequest,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Query() query: unknown,
  ) {
    const input: ApplicationQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: ApplicationQueryDto,
    });
    return this.applications.listPostApplications(request.auth.userId, postId.toLowerCase(), input);
  }

  @Get('me/applications')
  @ApiOperation({
    operationId: 'listMyApplications',
    summary: 'Track current and historical applications submitted by the caller',
    description:
      'Newest submissions first, then ID descending. Status filters use effective expiration.',
  })
  @ApiEnumQuery('status', Object.values(ApplicationStatus))
  @ApiPageQuery()
  @ApiOkResponse({
    description: 'Page of the caller’s own applications.',
    schema: applicationPageSchema,
  })
  @ApiProblems(400, 403, 422)
  async listMine(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    const input: ApplicationQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: ApplicationQueryDto,
    });
    return this.applications.listMyApplications(request.auth.userId, input);
  }

  @Get('applications/:applicationId')
  @ApiOperation({
    operationId: 'getApplication',
    summary: 'Read the application and its current decision state',
    description: 'Visible only to the applicant and the current captain of the recruiting team.',
  })
  @ApiUuidPath('applicationId')
  @ApiOkResponse({
    description: 'Application, including the viewer’s current CV access.',
    schema: applicationSchema,
  })
  @ApiProblems(400, 403, 404)
  get(
    @Req() request: AuthenticatedRequest,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.applications.getApplication(request.auth.userId, applicationId.toLowerCase());
  }

  @Post('applications/:applicationId/withdraw')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'withdrawApplication',
    summary: 'Withdraw a pending application',
    description:
      'Applicant only. A repeat returns the withdrawn application. Another terminal status returns APPLICATION_NOT_PENDING.',
  })
  @ApiUuidPath('applicationId')
  @ApiOkResponse({ description: 'Withdrawn application.', schema: applicationSchema })
  @ApiProblems(400, 403, 404, 409)
  withdraw(
    @Req() request: AuthenticatedRequest,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.resolutions.resolve(request.auth.userId, applicationId.toLowerCase(), 'WITHDRAW');
  }

  @Post('applications/:applicationId/decision')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'decideApplication',
    summary: 'Accept or reject an application as the current captain',
    description:
      'Review a pending application on an open post. ACCEPT requires a VERIFIED competition and atomically creates membership, consumes one seat and closes affected applications. Replay the same decision without repeating effects.',
  })
  @ApiUuidPath('applicationId')
  @ApiBody({ schema: applicationDecisionSchema })
  @ApiOkResponse({
    description: 'Application with the recorded decision.',
    schema: applicationSchema,
  })
  @ApiProblems(400, 403, 404, 409, 422)
  async decide(
    @Req() request: AuthenticatedRequest,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() body: unknown,
  ) {
    const input: ApplicationDecisionDto = await createApiValidationPipe().transform(body, {
      type: 'body',
      metatype: ApplicationDecisionDto,
    });
    return this.resolutions.resolve(
      request.auth.userId,
      applicationId.toLowerCase(),
      input.decision,
    );
  }
}
