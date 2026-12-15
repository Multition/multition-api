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
import { Category } from '../generated/prisma/enums.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { problemSchema } from '../http/problem.schema.js';
import { competitionPageSchema, competitionSchema } from './competition.schema.js';
import { CompetitionsService } from './competitions.service.js';
import { CompetitionQueryDto } from './dto/competition-query.dto.js';

const problemContent = { 'application/problem+json': { schema: problemSchema } };

@ApiTags('Competitions')
@ApiBearerAuth('SupabaseBearer')
@ApiBadRequestResponse({ description: 'Invalid path ID or cursor.', content: problemContent })
@ApiUnauthorizedResponse({
  description: 'A valid Supabase access token is required.',
  headers: { 'WWW-Authenticate': { schema: { type: 'string' }, example: 'Bearer' } },
  content: problemContent,
})
@ApiForbiddenResponse({ description: 'A completed profile is required.', content: problemContent })
@ApiDefaultResponse({
  description: 'Unexpected server or dependency error.',
  content: problemContent,
})
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/competitions')
export class CompetitionsController {
  constructor(@Inject(CompetitionsService) private readonly competitions: CompetitionsService) {}

  @Get()
  @ApiOperation({
    operationId: 'listCompetitions',
    summary: 'Browse or search verified competitions',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Trimmed, case- and accent-insensitive title or organizer substring.',
    schema: { type: 'string', maxLength: 100 },
  })
  @ApiQuery({ name: 'category', required: false, enum: Object.values(Category) })
  @ApiQuery({
    name: 'featured',
    required: false,
    description:
      'True selects featured competitions; false or omission includes all matching entries.',
    schema: { type: 'boolean', default: false },
  })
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
  @ApiOkResponse({ description: 'Page of verified competitions.', schema: competitionPageSchema })
  @ApiUnprocessableEntityResponse({ description: 'Invalid query fields.', content: problemContent })
  async listCompetitions(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    // Explicit metatype also validates queries in the tsx development runtime.
    const input: CompetitionQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: CompetitionQueryDto,
    });
    return this.competitions.listCompetitions(request.auth.userId, input);
  }

  @Get(':competitionId')
  @ApiOperation({ operationId: 'getCompetition', summary: 'Inspect a verified competition' })
  @ApiParam({ name: 'competitionId', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({ description: 'Competition details.', schema: competitionSchema })
  @ApiNotFoundResponse({
    description: 'Competition is missing or not verified.',
    content: problemContent,
  })
  getCompetition(@Param('competitionId', ParseUUIDPipe) competitionId: string) {
    return this.competitions.getCompetition(competitionId);
  }
}
