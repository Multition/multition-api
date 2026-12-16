import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { closePendingApplications, expirePost } from '../recruitment/recruitment-post-lifecycle.js';
import { recordCompetitionDecisionNotifications } from '../notifications/record-competition-decision.js';
import { CompetitionReviewService } from './competition-review.service.js';

@Injectable()
export class CompetitionMergeService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CompetitionReviewService) private readonly reviews: CompetitionReviewService,
  ) {}

  merge(
    actorId: string,
    sourceId: string,
    canonicalCompetitionId: string,
    closeConflictingTeams: boolean,
  ): Promise<components['schemas']['CompetitionReview']> {
    const canonicalId = canonicalCompetitionId.toLowerCase();
    if (sourceId.toLowerCase() === canonicalId) {
      throw new ApiProblem({
        status: 422,
        code: 'VALIDATION_FAILED',
        title: 'Validation failed',
        detail: 'Check the supplied fields.',
        errors: [
          {
            field: 'canonicalCompetitionId',
            message: 'Select a different destination competition.',
          },
        ],
      });
    }
    return this.database.$transaction(
      async (tx) => {
        // A fixed order serializes merges sharing a source or destination without locking in reverse.
        await tx.$queryRaw`
          SELECT competition_id FROM competition
          WHERE competition_id IN (${sourceId}::uuid, ${canonicalId}::uuid)
          ORDER BY competition_id FOR UPDATE
        `;
        const source = await tx.competition.findUnique({ where: { id: sourceId } });
        if (!source) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Competition not found',
            detail: 'The requested source competition is unavailable.',
          });
        }
        if (
          source.verificationStatus === 'MERGED' &&
          source.mergedIntoCompetitionId === canonicalId
        ) {
          return this.reviews.getCompetitionReview(source.id, tx);
        }
        if (source.verificationStatus !== 'PENDING_VERIFICATION') {
          throw new ApiProblem({
            status: 409,
            code: 'COMPETITION_REVIEW_RESOLVED',
            title: 'Competition review already resolved',
            detail: 'Reload the current review before choosing another decision.',
          });
        }
        const canonical = await tx.competition.findUnique({ where: { id: canonicalId } });
        if (!canonical) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Competition not found',
            detail: 'The requested destination competition is unavailable.',
          });
        }
        if (canonical.verificationStatus !== 'VERIFIED') {
          throw new ApiProblem({
            status: 422,
            code: 'VALIDATION_FAILED',
            title: 'Validation failed',
            detail: 'Check the supplied fields.',
            errors: [
              {
                field: 'canonicalCompetitionId',
                message: 'Select a verified destination competition.',
              },
            ],
          });
        }
        await tx.$queryRaw`
          SELECT team_id FROM team WHERE competition_id IN (${source.id}::uuid, ${canonical.id}::uuid)
          ORDER BY team_id FOR UPDATE
        `;
        const sourceTeams = await tx.team.findMany({
          where: { competitionId: source.id },
          orderBy: { id: 'asc' },
          include: {
            memberships: {
              where: { role: 'CAPTAIN', endedAt: null },
              select: { userId: true },
            },
          },
        });
        const destinationMembers = await tx.teamMembership.findMany({
          where: { competitionId: canonical.id, endedAt: null },
          select: { userId: true },
        });
        const destinationUsers = new Set(destinationMembers.map(({ userId }) => userId));
        const movingTeamIds: string[] = [];
        const conflictingTeamIds: string[] = [];
        const movingCaptainIds: string[] = [];
        for (const team of sourceTeams) {
          const captain = team.memberships[0];
          if (!captain) {
            throw new Error('A recruiting team must have a current captain.');
          }
          const sizeConflict =
            (canonical.minTeamSize !== null && team.targetTeamSize < canonical.minTeamSize) ||
            (canonical.maxTeamSize !== null && team.targetTeamSize > canonical.maxTeamSize);
          if (sizeConflict || destinationUsers.has(captain.userId)) {
            conflictingTeamIds.push(team.id);
          } else {
            movingTeamIds.push(team.id);
            movingCaptainIds.push(captain.userId);
          }
        }
        if (conflictingTeamIds.length > 0 && !closeConflictingTeams) {
          throw new ApiProblem({
            status: 409,
            code: 'COMPETITION_MERGE_CONFLICT',
            title: 'Competition merge conflict',
            detail:
              'Some teams have an incompatible size or a captain already in the destination competition. Confirm closure of conflicting recruitment to continue.',
          });
        }
        if (movingCaptainIds.length > 0) {
          await tx.$queryRaw(Prisma.sql`
            SELECT user_id FROM user_profile
            WHERE user_id IN (${Prisma.join(movingCaptainIds.map((id) => Prisma.sql`${id}::uuid`))})
            ORDER BY user_id FOR NO KEY UPDATE
          `);
        }
        await tx.$queryRaw`
          SELECT p.post_id FROM recruitment_post p JOIN team t ON t.team_id = p.team_id
          WHERE t.competition_id IN (${source.id}::uuid, ${canonical.id}::uuid)
          ORDER BY p.post_id FOR UPDATE OF p
        `;
        const now = new Date();
        const expiredPosts = await tx.recruitmentPost.findMany({
          where: {
            status: 'OPEN',
            closesAt: { lte: now },
            OR: [
              { team: { competitionId: source.id } },
              {
                team: { competitionId: canonical.id },
                applications: {
                  some: { applicantId: { in: movingCaptainIds }, status: 'PENDING' },
                },
              },
            ],
          },
          orderBy: { id: 'asc' },
        });
        for (const post of expiredPosts) {
          await expirePost(tx, post.id, post.closesAt, now);
        }
        if (conflictingTeamIds.length > 0) {
          await tx.recruitmentPost.updateMany({
            where: { teamId: { in: conflictingTeamIds }, status: 'OPEN' },
            data: {
              status: 'CLOSED',
              moderationClosedReason: 'COMPETITION_MERGE_CONFLICT',
              updatedAt: now,
            },
          });
          await closePendingApplications(
            tx,
            { post: { teamId: { in: conflictingTeamIds } } },
            'COMPETITION_MERGE_CONFLICT',
            now,
            actorId,
          );
        }
        if (movingTeamIds.length > 0) {
          // The composite FK cascades competitionId to current and historical memberships.
          await tx.team.updateMany({
            where: { id: { in: movingTeamIds } },
            data: { competitionId: canonical.id },
          });
          const members = await tx.teamMembership.findMany({
            where: { competitionId: canonical.id, endedAt: null },
            select: { userId: true },
          });
          await closePendingApplications(
            tx,
            {
              post: { teamId: { in: movingTeamIds } },
              applicantId: { in: members.map(({ userId }) => userId) },
            },
            'ALREADY_IN_TEAM',
            now,
            null,
          );
          await closePendingApplications(
            tx,
            {
              applicantId: { in: movingCaptainIds },
              post: { team: { competitionId: canonical.id } },
            },
            'ALREADY_IN_TEAM',
            now,
            null,
          );
        }
        await tx.competition.update({
          where: { id: source.id },
          data: {
            verificationStatus: 'MERGED',
            mergedIntoCompetitionId: canonical.id,
            updatedAt: now,
          },
        });
        await recordCompetitionDecisionNotifications(tx, {
          teamIds: sourceTeams.map(({ id }) => id),
          actorId,
          type: 'COMPETITION_MERGED',
        });
        return this.reviews.getCompetitionReview(source.id, tx);
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
