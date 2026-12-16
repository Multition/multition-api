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
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { ApiPageQuery } from '../http/cursor-page.swagger.js';
import { problemSchema } from '../http/problem.schema.js';
import { CompetitionAdminGuard } from './competition-admin.guard.js';
import { CompetitionReviewService } from './competition-review.service.js';
import { competitionReviewPageSchema, competitionReviewSchema } from './competition.schema.js';
import { CompetitionReviewQueryDto } from './dto/competition-review-query.dto.js';

const problemContent = { 'application/problem+json': { schema: problemSchema } };

@ApiTags('Competitions')
@ApiBearerAuth('SupabaseBearer')
@ApiBadRequestResponse({ description: 'Invalid path ID or cursor.', content: problemContent })
@ApiUnauthorizedResponse({
  description: 'A valid Supabase access token is required.',
  headers: { 'WWW-Authenticate': { schema: { type: 'string' }, example: 'Bearer' } },
  content: problemContent,
})
@ApiForbiddenResponse({
  description: 'A completed profile and competition administrator permission are required.',
  content: problemContent,
})
@ApiDefaultResponse({
  description: 'Unexpected server or dependency error.',
  content: problemContent,
})
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard, CompetitionAdminGuard)
@Controller('v1/admin/competitions')
export class AdminCompetitionsController {
  constructor(
    @Inject(CompetitionReviewService) private readonly reviews: CompetitionReviewService,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listPendingCompetitions',
    summary: 'List pending competition proposals for an administrator',
    description: 'Admin only. Order by proposal creation time ascending, then ID ascending.',
  })
  @ApiPageQuery()
  @ApiOkResponse({
    description: 'Pending proposals with recruitment context.',
    schema: competitionReviewPageSchema,
  })
  @ApiUnprocessableEntityResponse({ description: 'Invalid query fields.', content: problemContent })
  async listPendingCompetitions(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    const input: CompetitionReviewQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: CompetitionReviewQueryDto,
    });
    return this.reviews.listPendingCompetitions(request.auth.userId, input);
  }

  @Get(':competitionId')
  @ApiOperation({
    operationId: 'getCompetitionReview',
    summary: 'Open a competition for administrative review',
    description: 'Admin only. Returns the record in any verification status.',
  })
  @ApiParam({ name: 'competitionId', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({
    description: 'Competition and review context.',
    schema: competitionReviewSchema,
  })
  @ApiNotFoundResponse({ description: 'The competition is unavailable.', content: problemContent })
  getCompetitionReview(@Param('competitionId', ParseUUIDPipe) competitionId: string) {
    return this.reviews.getCompetitionReview(competitionId);
  }
}
