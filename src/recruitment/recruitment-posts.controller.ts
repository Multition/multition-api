import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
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
import { problemSchema } from '../http/problem.schema.js';
import { RecruitmentPostQueryDto } from './dto/recruitment-post-query.dto.js';
import {
  recruitmentPostDetailSchema,
  recruitmentPostPageSchema,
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
  constructor(@Inject(RecruitmentPostsService) private readonly posts: RecruitmentPostsService) {}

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
}
