import {
  Controller,
  Delete,
  Get,
  HttpCode,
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
  ApiConflictResponse,
  ApiDefaultResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiNoContentResponse,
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
import { PostStatus, TeamRole } from '../generated/prisma/enums.js';
import { createApiValidationPipe } from '../http/api-validation.pipe.js';
import { ApiPageQuery } from '../http/cursor-page.swagger.js';
import { problemSchema } from '../http/problem.schema.js';
import { managedRecruitmentPostPageSchema } from '../recruitment/recruitment-post.schema.js';
import { TeamMembershipService } from './team-membership.service.js';
import { ManagedPostsQueryDto, MyTeamsQueryDto } from './team-query.dto.js';
import { myTeamPageSchema, teamDetailSchema } from './teams.schema.js';
import { TeamsService } from './teams.service.js';

const problemContent = { 'application/problem+json': { schema: problemSchema } };
const invalidQuery = { description: 'Invalid query fields.', content: problemContent };

@ApiTags('Teams')
@ApiBearerAuth('SupabaseBearer')
@ApiBadRequestResponse({ description: 'Invalid path ID or cursor.', content: problemContent })
@ApiUnauthorizedResponse({ description: 'A valid access token is required.', content: problemContent })
@ApiForbiddenResponse({ description: 'A completed profile is required.', content: problemContent })
@ApiDefaultResponse({ description: 'Unexpected server or dependency error.', content: problemContent })
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1')
export class TeamsController {
  constructor(
    @Inject(TeamsService) private readonly teams: TeamsService,
    @Inject(TeamMembershipService) private readonly memberships: TeamMembershipService,
  ) {}

  @Get('me/teams')
  @ApiOperation({ operationId: 'listMyTeams', summary: "List the caller's current teams" })
  @ApiQuery({ name: 'competitionId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({ name: 'role', required: false, schema: { type: 'string', enum: Object.values(TeamRole) } })
  @ApiPageQuery()
  @ApiOkResponse({ description: 'Page of current team memberships.', schema: myTeamPageSchema })
  @ApiUnprocessableEntityResponse(invalidQuery)
  async listMyTeams(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    const input: MyTeamsQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: MyTeamsQueryDto,
    });
    return this.teams.listMyTeams(request.auth.userId, input);
  }

  @Get('teams/:teamId')
  @ApiOperation({ operationId: 'getTeam', summary: 'View the confirmed roster and locate the team conversation' })
  @ApiParam({ name: 'teamId', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({ description: 'Roster, capacity and conversation.', schema: teamDetailSchema })
  @ApiNotFoundResponse({ description: 'The team is unavailable to the caller.', content: problemContent })
  getTeam(@Req() request: AuthenticatedRequest, @Param('teamId', ParseUUIDPipe) teamId: string) {
    return this.teams.getTeam(request.auth.userId, teamId);
  }

  @Get('teams/:teamId/recruitment-posts')
  @ApiOperation({ operationId: 'listManagedRecruitmentPosts', summary: "List a team's current and historical recruitment posts" })
  @ApiParam({ name: 'teamId', schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({ name: 'status', required: false, schema: { type: 'string', enum: Object.values(PostStatus) } })
  @ApiPageQuery()
  @ApiOkResponse({ description: 'Posts with application counts and edit-state information.', schema: managedRecruitmentPostPageSchema })
  @ApiForbiddenResponse({ description: 'A completed profile and current captain permission are required.', content: problemContent })
  @ApiNotFoundResponse({ description: 'The team is unavailable to the caller.', content: problemContent })
  @ApiUnprocessableEntityResponse(invalidQuery)
  async listManagedPosts(
    @Req() request: AuthenticatedRequest,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Query() query: unknown,
  ) {
    const input: ManagedPostsQueryDto = await createApiValidationPipe().transform(query, {
      type: 'query',
      metatype: ManagedPostsQueryDto,
    });
    return this.teams.listManagedPosts(request.auth.userId, teamId.toLowerCase(), input);
  }

  @Delete('teams/:teamId/members/:membershipId')
  @HttpCode(204)
  @ApiOperation({
    operationId: 'removeTeamMembership',
    summary: 'Leave a team or remove a regular member',
    description:
      'A regular member may end their own membership; the current captain may remove other members but cannot leave. Revoke team chat access and retain historical decisions and messages. A permitted replay returns 204 without affecting a later membership.',
  })
  @ApiParam({ name: 'teamId', schema: { type: 'string', format: 'uuid' } })
  @ApiParam({ name: 'membershipId', schema: { type: 'string', format: 'uuid' } })
  @ApiNoContentResponse({ description: 'This membership is inactive.' })
  @ApiForbiddenResponse({
    description: 'A completed profile and permission to remove this member are required.',
    content: problemContent,
  })
  @ApiNotFoundResponse({
    description: 'The membership is unavailable to the caller.',
    content: problemContent,
  })
  @ApiConflictResponse({
    description: 'The captain cannot leave the team.',
    content: problemContent,
  })
  removeMembership(
    @Req() request: AuthenticatedRequest,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
  ) {
    return this.memberships.remove(
      request.auth.userId,
      teamId.toLowerCase(),
      membershipId.toLowerCase(),
    );
  }
}
