import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import { expirePost } from '../recruitment/recruitment-post-lifecycle.js';
import { applicationBlockingResubmission } from './application-eligibility.js';
import { applicationInclude, toApplication } from './application.mapper.js';
import { ApplicationsService } from './applications.service.js';
import type { SubmitApplicationDto } from './dto.js';

class TeamCompetitionChanged extends Error {}
class PostExpired extends Error {}

function postNotOpen() {
  return new ApiProblem({
    status: 409,
    code: 'POST_NOT_OPEN',
    title: 'Recruitment post is not open',
    detail: 'Applications require an open recruitment post with a remaining seat.',
  });
}

@Injectable()
export class ApplicationSubmissionService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ApplicationsService) private readonly applications: ApplicationsService,
  ) {}

  async submit(
    userId: string,
    postId: string,
    key: unknown,
    input: SubmitApplicationDto,
    requestHash: string,
  ) {
    userId = userId.toLowerCase();
    // A team can move once from a pending source into a verified competition.
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.submitOnce(userId, postId, key, input, requestHash);
      } catch (error) {
        if (error instanceof TeamCompetitionChanged && attempt === 0) {
          continue;
        }
        if (error instanceof PostExpired) {
          // Failed submissions must not become successful retry records. Materialize expiry in
          // its own transaction after the failed idempotent write has released its locks.
          await this.recordExpiry(postId);
          throw postNotOpen();
        }
        throw error;
      }
    }
  }

  private submitOnce(
    userId: string,
    postId: string,
    key: unknown,
    input: SubmitApplicationDto,
    requestHash: string,
  ) {
    return this.idempotency.execute<components['schemas']['Application']>({
      userId,
      method: 'POST',
      path: `/v1/recruitment-posts/${postId}/applications`,
      key,
      requestHash,
      resultKind: 'APPLICATION',
      write: async (tx) => {
        const reference = await tx.recruitmentPost.findUnique({
          where: { id: postId },
          select: { teamId: true, team: { select: { competitionId: true } } },
        });
        if (!reference) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Recruitment post not found',
            detail: 'The requested recruitment post is unavailable.',
          });
        }
        await tx.$queryRaw`SELECT competition_id FROM competition WHERE competition_id = ${reference.team.competitionId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT team_id FROM team WHERE team_id = ${reference.teamId}::uuid FOR UPDATE`;
        const team = await tx.team.findUniqueOrThrow({ where: { id: reference.teamId } });
        if (team.competitionId !== reference.team.competitionId) {
          throw new TeamCompetitionChanged();
        }
        await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR NO KEY UPDATE`;
        await tx.$queryRaw`SELECT post_id FROM recruitment_post WHERE post_id = ${postId}::uuid FOR UPDATE`;
        const existing = await tx.application.findFirst({
          where: { postId, applicantId: userId, ...applicationBlockingResubmission },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        if (existing) {
          throw new ApiProblem({
            status: 409,
            code: 'APPLICATION_EXISTS',
            title: 'Application already exists',
            detail: 'The caller already has an application for this post.',
            resource: { kind: 'APPLICATION', id: existing.id },
          });
        }
        const membership = await tx.teamMembership.findFirst({
          where: { userId, competitionId: team.competitionId, endedAt: null },
          select: { id: true },
        });
        if (membership) {
          throw new ApiProblem({
            status: 409,
            code: 'ALREADY_IN_TEAM',
            title: 'Already in a team',
            detail: 'The caller already belongs to a team in this competition.',
          });
        }
        const post = await tx.recruitmentPost.findUniqueOrThrow({ where: { id: postId } });
        if (post.status === 'OPEN' && post.closesAt <= new Date()) {
          throw new PostExpired();
        }
        if (post.status !== 'OPEN' || post.slotsFilled >= post.slotsTotal) {
          throw postNotOpen();
        }
        if (input.cvId != null) {
          await this.requireCurrentCv(tx, userId, input.cvId);
        }
        // CV validation may wait for a replacement/retirement transaction.
        const now = new Date();
        if (post.closesAt <= now) {
          throw new PostExpired();
        }
        const record = await tx.application.create({
          data: {
            postId,
            applicantId: userId,
            message: input.message || null,
            cvId: input.cvId ?? null,
            createdAt: now,
          },
          include: applicationInclude,
        });
        const captain = record.post.team.memberships[0];
        if (!captain) {
          throw new Error('A recruiting team must have a current captain.');
        }
        await recordNotifications(tx, [
          {
            recipientId: captain.userId,
            actorId: userId,
            type: 'APPLICATION_SUBMITTED',
            applicationId: record.id,
          },
        ]);
        return { id: record.id, body: toApplication(record, userId, now) };
      },
      replay: (tx, applicationId) =>
        this.applications.findAccessibleApplication(tx, userId, applicationId),
    });
  }

  private async requireCurrentCv(tx: Prisma.TransactionClient, userId: string, cvId: string) {
    await tx.$queryRaw`
      SELECT cv_id FROM cv_document WHERE cv_id = ${cvId}::uuid AND user_id = ${userId}::uuid FOR SHARE
    `;
    const cv = await tx.cvDocument.findFirst({
      where: { id: cvId, userId, retiredAt: null },
      select: { id: true },
    });
    if (!cv) {
      throw new ApiProblem({
        status: 409,
        code: 'CV_NOT_CURRENT',
        title: 'CV is not current',
        detail: 'Select the caller’s current CV before sharing it.',
      });
    }
  }

  private recordExpiry(postId: string) {
    return this.database.$transaction(async (tx) => {
      const reference = await tx.recruitmentPost.findUnique({
        where: { id: postId },
        select: { teamId: true },
      });
      if (!reference) {
        return;
      }
      await tx.$queryRaw`SELECT team_id FROM team WHERE team_id = ${reference.teamId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT post_id FROM recruitment_post WHERE post_id = ${postId}::uuid FOR UPDATE`;
      const post = await tx.recruitmentPost.findUniqueOrThrow({ where: { id: postId } });
      const now = new Date();
      if (post.status === 'OPEN' && post.closesAt <= now) {
        await expirePost(tx, post.id, post.closesAt, now);
      }
    });
  }
}
