import {
  Body,
  Controller,
  Get,
  Headers,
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
  applicationPageSchema,
  applicationSchema,
  submitApplicationSchema,
} from './application.schema.js';
import { ApplicationSubmissionService } from './application-submission.service.js';
import { ApplicationsService } from './applications.service.js';
import { ApplicationQueryDto, SubmitApplicationDto } from './dto.js';

@ApiTags('Applications')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1')
export class ApplicationsController {
  constructor(
    @Inject(ApplicationsService) private readonly applications: ApplicationsService,
    @Inject(ApplicationSubmissionService)
    private readonly submissions: ApplicationSubmissionService,
  ) {}

  @Post('recruitment-posts/:postId/applications')
  @ApiOperation({
    operationId: 'submitApplication',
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
}
