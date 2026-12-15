import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiDefaultResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { ApiProblem } from '../http/api-problem.js';
import { problemSchema } from '../http/problem.schema.js';
import { RecruitmentPostQueryDto } from './dto/recruitment-post-query.dto.js';
import { UpdateRecruitmentPostDto } from './dto/update-recruitment-post.dto.js';
import { RecruitmentPostManagementService } from './recruitment-post-management.service.js';
import {
  managedRecruitmentPostSchema,
  recruitmentPostDetailSchema,
  recruitmentPostPageSchema,
  updateRecruitmentPostSchema,
} from './recruitment-post.schema.js';
import { RecruitmentPostsService } from './recruitment-posts.service.js';

const problemContent = { 'application/problem+json': { schema: problemSchema } };

@ApiTags('Recruitment')
@ApiBearerAuth('SupabaseBearer')
@ApiBadRequestResponse({ description: 'Invalid path ID or cursor.', content: problemContent })
@ApiUnauthorizedResponse({
  description: 'A valid Supabase access token is required.',
  headers: { 'WWW-Authenticate': { schema: { type: 'string' }, example: 'Bearer' } },
  content: problemContent,
})
@ApiForbiddenResponse({ description: 'A completed profile is required.', content: problemContent })
@ApiNotFoundResponse({
  description: 'The requested resource is unavailable.',
  content: problemContent,
})
@ApiDefaultResponse({
  description: 'Unexpected server or dependency error.',
  content: problemContent,
})
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/recruitment-posts')
export class RecruitmentPostsController {
  constructor(
    @Inject(RecruitmentPostsService) private readonly posts: RecruitmentPostsService,
    @Inject(RecruitmentPostManagementService)
    private readonly management: RecruitmentPostManagementService,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listRecruitmentPosts',
    summary: 'Search or list open recruitment posts for a competition',
    description:
      'Search includes verified and pending competitions. A competitionId filter requires a verified competition. Only effectively open posts with remaining seats are listed, newest first, then ID descending.',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description:
      'Trimmed, case- and accent-insensitive team, role, skill or competition substring.',
    schema: { type: 'string', maxLength: 100 },
  })
  @ApiQuery({ name: 'competitionId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({
    name: 'cursor',
    required: false,
    schema: { type: 'string', minLength: 1, maxLength: 2048 },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
  })
  @ApiOkResponse({
    description: 'Page of open recruitment posts.',
    schema: recruitmentPostPageSchema,
  })
  @ApiUnprocessableEntityResponse({ description: 'Invalid query fields.', content: problemContent })
  async listRecruitmentPosts(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    // Explicit metatype also validates queries in the tsx development runtime.
    const input: RecruitmentPostQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: RecruitmentPostQueryDto,
    });
    return this.posts.listRecruitmentPosts(request.auth.userId, input);
  }

  @Get(':postId')
  @ApiOperation({
    operationId: 'getRecruitmentPost',
    summary: "View a recruitment post and the caller's application eligibility",
    description:
      'Known posts remain readable after closure. Eligibility is evaluated again when an application is submitted.',
  })
  @ApiParam({ name: 'postId', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({
    description: 'Post and viewer-specific eligibility.',
    schema: recruitmentPostDetailSchema,
  })
  getRecruitmentPost(
    @Req() request: AuthenticatedRequest,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.posts.getRecruitmentPost(request.auth.userId, postId);
  }

  @Patch(':postId')
  @ApiOperation({
    operationId: 'editRecruitmentPost',
    summary: 'Update an open recruitment post',
    description:
      'Current captain only. Role and seat count are locked after any application exists.',
  })
  @ApiParam({ name: 'postId', schema: { type: 'string', format: 'uuid' } })
  @ApiBody({ schema: updateRecruitmentPostSchema })
  @ApiOkResponse({
    description: 'Current post after the update.',
    schema: managedRecruitmentPostSchema,
  })
  @ApiForbiddenResponse({
    description: 'A completed profile and current captain permission are required.',
    content: problemContent,
  })
  @ApiConflictResponse({
    description: 'Post is not open, fields are locked or team capacity is exceeded.',
    content: problemContent,
  })
  @ApiUnprocessableEntityResponse({
    description: 'Invalid update fields.',
    content: problemContent,
  })
  async editRecruitmentPost(
    @Req() request: AuthenticatedRequest,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() body: unknown,
  ) {
    const input: UpdateRecruitmentPostDto = await createApiValidationPipe().transform(body, {
      type: 'body',
      metatype: UpdateRecruitmentPostDto,
    });
    const errors = [];
    if (!Object.values(input).some((value) => value !== undefined)) {
      errors.push({ field: 'body', message: 'Supply at least one field to update.' });
    }
    if (input.commitment && input.commitment.minHoursPerWeek > input.commitment.maxHoursPerWeek) {
      errors.push({
        field: 'commitment.minHoursPerWeek',
        message: 'The minimum hours must not exceed the maximum.',
      });
    }
    if (errors.length > 0) {
      throw new ApiProblem({
        status: 422,
        code: 'VALIDATION_FAILED',
        title: 'Validation failed',
        detail: 'Check the supplied fields.',
        errors,
      });
    }
    return this.management.editPost(request.auth.userId, postId, input);
  }

  @Post(':postId/close')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'closeRecruitmentPost',
    summary: 'Close a post and release its unfilled seats',
    description:
      'Current captain only. Pending applications close in the same transaction. Repeating a manual closure returns the current post.',
  })
  @ApiParam({ name: 'postId', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({ description: 'Closed recruitment post.', schema: managedRecruitmentPostSchema })
  @ApiForbiddenResponse({
    description: 'A completed profile and current captain permission are required.',
    content: problemContent,
  })
  @ApiConflictResponse({
    description: 'The post is already filled, expired or closed by moderation.',
    content: problemContent,
  })
  closeRecruitmentPost(
    @Req() request: AuthenticatedRequest,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.management.closePost(request.auth.userId, postId);
  }
}
