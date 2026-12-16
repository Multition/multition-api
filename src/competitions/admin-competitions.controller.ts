import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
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
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { ApiProblem } from '../http/api-problem.js';
import { ApiPageQuery } from '../http/cursor-page.swagger.js';
import { problemSchema } from '../http/problem.schema.js';
import { CompetitionAdminGuard } from './competition-admin.guard.js';
import { CompetitionModerationService } from './competition-moderation.service.js';
import { CompetitionReviewService } from './competition-review.service.js';
import {
  competitionReviewInputSchema,
  competitionReviewPageSchema,
  competitionReviewSchema,
} from './competition.schema.js';
import { CompetitionReviewQueryDto } from './dto/competition-review-query.dto.js';
import { CompetitionReviewDto } from './dto/competition-review.dto.js';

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
    @Inject(CompetitionModerationService) private readonly moderation: CompetitionModerationService,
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

  @Patch(':competitionId')
  @ApiOperation({
    operationId: 'resolveCompetitionReview',
    summary: 'Verify, correct, merge, or reject a competition',
    description:
      'Admin only. VERIFY corrects and verifies a pending record; UPDATE corrects a verified record; MERGE moves eligible teams to a verified competition and closes conflicting recruitment only with explicit confirmation; REJECT closes open recruitment and pending applications. All decisions preserve history and are atomic.',
  })
  @ApiParam({ name: 'competitionId', schema: { type: 'string', format: 'uuid' } })
  @ApiBody({ schema: competitionReviewInputSchema })
  @ApiOkResponse({
    description: 'Updated source record and its current review state.',
    schema: competitionReviewSchema,
  })
  @ApiNotFoundResponse({ description: 'The competition is unavailable.', content: problemContent })
  @ApiConflictResponse({
    description:
      'The review is resolved, the source URL belongs to another competition, or teams conflict with the merge destination.',
    content: problemContent,
  })
  @ApiUnprocessableEntityResponse({
    description: 'Invalid review fields or incompatible team size limits.',
    content: problemContent,
  })
  async resolveCompetitionReview(
    @Req() request: AuthenticatedRequest,
    @Param('competitionId', ParseUUIDPipe) competitionId: string,
    @Body() body: unknown,
  ) {
    const input: CompetitionReviewDto = await createApiValidationPipe().transform(body, {
      type: 'body',
      metatype: CompetitionReviewDto,
    });
    const errors = [];
    if (input.action === 'UPDATE' && input.changes === undefined) {
      errors.push({ field: 'changes', message: 'Supply corrections for UPDATE.' });
    }
    if (
      input.changes !== undefined &&
      !Object.values(input.changes).some((value) => value !== undefined)
    ) {
      errors.push({ field: 'changes', message: 'Supply at least one correction.' });
    }
    if (input.action === 'REJECT') {
      if (input.reason === undefined) {
        errors.push({ field: 'reason', message: 'Supply a rejection reason.' });
      }
    } else if (input.reason !== undefined) {
      errors.push({ field: 'reason', message: 'A reason is accepted only for REJECT.' });
    }
    if ((input.action === 'REJECT' || input.action === 'MERGE') && input.changes !== undefined) {
      errors.push({
        field: 'changes',
        message: 'Corrections are accepted only for VERIFY or UPDATE.',
      });
    }
    if (input.action === 'MERGE') {
      if (input.canonicalCompetitionId === undefined) {
        errors.push({
          field: 'canonicalCompetitionId',
          message: 'Select the destination competition.',
        });
      }
    } else {
      if (input.canonicalCompetitionId !== undefined) {
        errors.push({
          field: 'canonicalCompetitionId',
          message: 'A destination is accepted only for MERGE.',
        });
      }
      if (input.closeConflictingTeams !== undefined) {
        errors.push({
          field: 'closeConflictingTeams',
          message: 'Closure confirmation is accepted only for MERGE.',
        });
      }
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
    return this.moderation.resolve(request.auth.userId, competitionId, input);
  }
}
