import { Inject, Injectable } from '@nestjs/common';

import { DatabaseService } from '../database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import { closePendingApplications, expirePost } from '../recruitment/recruitment-post-lifecycle.js';
import { applicationInclude, toApplication, type ApplicationRecord } from './application.mapper.js';

type ApplicationAction = 'WITHDRAW' | 'ACCEPT' | 'REJECT';
const statusByAction = { WITHDRAW: 'WITHDRAWN', ACCEPT: 'ACCEPTED', REJECT: 'REJECTED' } as const;
class TeamCompetitionChanged extends Error {}

function notPending(applicationId: string) {
  return new ApiProblem({
    status: 409,
    code: 'APPLICATION_NOT_PENDING',
    title: 'Application already resolved',
    detail: 'Reload the application to see its recorded decision.',
    resource: { kind: 'APPLICATION', id: applicationId },
  });
}

@Injectable()
export class ApplicationResolutionService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async resolve(userId: string, applicationId: string, action: ApplicationAction) {
    userId = userId.toLowerCase();
    // A pending competition can move its teams into a verified destination once.
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await this.resolveOnce(userId, applicationId, action);
        if ('problem' in result) {
          throw result.problem;
        }
        return result.body;
      } catch (error) {
        if (error instanceof TeamCompetitionChanged && attempt === 0) {
          continue;
        }
        throw error;
      }
    }
  }

  private resolveOnce(userId: string, applicationId: string, action: ApplicationAction) {
    return this.database.$transaction(
      async (tx) => {
        const record = await this.loadAndLockApplication(tx, userId, applicationId, action);
        const isCaptain = record.post.team.memberships.some((member) => member.userId === userId);
        if (record.applicantId !== userId && !isCaptain) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Application not found',
            detail: 'The requested application is unavailable.',
          });
        }
        const permitted = action === 'WITHDRAW' ? record.applicantId === userId : isCaptain;
        if (!permitted) {
          throw new ApiProblem({
            status: 403,
            code: 'FORBIDDEN',
            title: 'Application action is not permitted',
            detail: 'Only the applicant can withdraw; only the current captain can decide.',
          });
        }
        const nextStatus = statusByAction[action];
        const now = new Date();
        if (record.status === nextStatus) {
          return { body: toApplication(record, userId, now) };
        }
        if (record.status !== 'PENDING') {
          throw notPending(applicationId);
        }
        if (record.post.status === 'OPEN' && record.post.closesAt <= now) {
          await expirePost(tx, record.postId, record.post.closesAt, now);
          // Commit the expiry and its notifications even though the requested decision failed.
          return { problem: notPending(applicationId) };
        }
        if (record.post.status !== 'OPEN') {
          throw new ApiProblem({
            status: 409,
            code: 'POST_NOT_OPEN',
            title: 'Recruitment post is not open',
            detail: 'Only pending applications on an open recruitment post can be resolved.',
          });
        }
        if (action === 'ACCEPT') {
          await this.accept(tx, record, userId, now);
        } else {
          await tx.application.update({
            where: { id: applicationId },
            data: { status: nextStatus, resolvedAt: now },
          });
          const recipientId =
            action === 'WITHDRAW' ? record.post.team.memberships[0]!.userId : record.applicantId;
          await recordNotifications(tx, [
            {
              recipientId,
              actorId: userId,
              type: action === 'WITHDRAW' ? 'APPLICATION_WITHDRAWN' : 'APPLICATION_REJECTED',
              applicationId,
            },
          ]);
        }
        const current = await tx.application.findUniqueOrThrow({
          where: { id: applicationId },
          include: applicationInclude,
        });
        return { body: toApplication(current, userId, now) };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async loadAndLockApplication(
    tx: Prisma.TransactionClient,
    userId: string,
    applicationId: string,
    action: ApplicationAction,
  ): Promise<ApplicationRecord> {
    const reference = await tx.application.findFirst({
      where: {
        id: applicationId,
        OR: [
          { applicantId: userId },
          {
            post: {
              team: { memberships: { some: { userId, role: 'CAPTAIN', endedAt: null } } },
            },
          },
        ],
      },
      select: {
        applicantId: true,
        post: { select: { teamId: true, team: { select: { competitionId: true } } } },
      },
    });
    if (!reference) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Application not found',
        detail: 'The requested application is unavailable.',
      });
    }
    const { applicantId } = reference;
    const {
      teamId,
      team: { competitionId },
    } = reference.post;

    // Membership decisions close applications across teams. Serialize these decisions with
    // publication/submission and moderation before taking any team, profile or post locks.
    await tx.$queryRaw`
      SELECT competition_id FROM competition WHERE competition_id = ${competitionId}::uuid FOR UPDATE
    `;
    const currentTeam = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
    if (currentTeam.competitionId !== competitionId) {
      throw new TeamCompetitionChanged();
    }
    await tx.$queryRaw`
      SELECT t.team_id FROM team t
      WHERE t.team_id = ${teamId}::uuid OR (
        ${action === 'ACCEPT'} AND t.competition_id = ${competitionId}::uuid
        AND EXISTS (
          SELECT 1 FROM recruitment_post p JOIN application a ON a.post_id = p.post_id
          WHERE p.team_id = t.team_id AND a.applicant_id = ${applicantId}::uuid AND a.status = 'PENDING'
        )
      )
      ORDER BY t.team_id FOR UPDATE OF t
    `;
    await tx.$queryRaw`
      SELECT user_id FROM user_profile WHERE user_id = ${applicantId}::uuid FOR NO KEY UPDATE
    `;
    // Take all affected post locks before updating any application. Management locks teams
    // first, so it cannot hold a later post while waiting for a post already held here.
    await tx.$queryRaw`
      SELECT p.post_id FROM recruitment_post p JOIN team t ON t.team_id = p.team_id
      WHERE EXISTS (
        SELECT 1 FROM application a WHERE a.post_id = p.post_id AND (
          a.application_id = ${applicationId}::uuid OR (
            ${action === 'ACCEPT'} AND t.competition_id = ${competitionId}::uuid
            AND a.applicant_id = ${applicantId}::uuid AND a.status = 'PENDING'
          )
        )
      )
      ORDER BY p.post_id FOR UPDATE OF p
    `;
    return tx.application.findUniqueOrThrow({
      where: { id: applicationId },
      include: applicationInclude,
    });
  }

  private async validateAcceptance(tx: Prisma.TransactionClient, record: ApplicationRecord) {
    const { applicantId, postId } = record;
    const {
      id: teamId,
      competition: { id: competitionId },
    } = record.post.team;
    const competition = await tx.competition.findUniqueOrThrow({ where: { id: competitionId } });
    if (competition.verificationStatus !== 'VERIFIED') {
      throw new ApiProblem({
        status: 409,
        code: 'COMPETITION_NOT_VERIFIED',
        title: 'Competition is not verified',
        detail: 'Wait for competition verification before accepting an applicant.',
      });
    }
    const membership = await tx.teamMembership.findFirst({
      where: { userId: applicantId, competitionId, endedAt: null },
      select: { id: true },
    });
    if (membership) {
      throw new ApiProblem({
        status: 409,
        code: 'ALREADY_IN_TEAM',
        title: 'Already in a team',
        detail: 'The applicant already belongs to a team in this competition.',
      });
    }
    const post = await tx.recruitmentPost.findUniqueOrThrow({ where: { id: postId } });
    if (post.slotsFilled >= post.slotsTotal) {
      throw new ApiProblem({
        status: 409,
        code: 'POST_NOT_OPEN',
        title: 'Recruitment post has no remaining seat',
        detail: 'Reload the recruitment post to see its current capacity.',
      });
    }
    const team = await tx.team.findUniqueOrThrow({
      where: { id: teamId },
      include: { _count: { select: { memberships: { where: { endedAt: null } } } } },
    });
    if (team._count.memberships >= team.targetTeamSize) {
      throw new ApiProblem({
        status: 409,
        code: 'TEAM_CAPACITY_EXCEEDED',
        title: 'Team capacity exceeded',
        detail: 'The recruiting team has no remaining member capacity.',
      });
    }
    return post;
  }

  private async accept(
    tx: Prisma.TransactionClient,
    record: ApplicationRecord,
    actorId: string,
    now: Date,
  ) {
    const { id: applicationId, applicantId, postId } = record;
    const {
      id: teamId,
      competition: { id: competitionId },
    } = record.post.team;
    const post = await this.validateAcceptance(tx, record);
    const expiredPosts = await tx.recruitmentPost.findMany({
      where: {
        team: { competitionId },
        status: 'OPEN',
        closesAt: { lte: now },
        applications: { some: { applicantId, status: 'PENDING' } },
      },
      orderBy: { id: 'asc' },
    });
    for (const expired of expiredPosts) {
      await expirePost(tx, expired.id, expired.closesAt, now);
    }
    await tx.application.update({
      where: { id: applicationId },
      data: { status: 'ACCEPTED', resolvedAt: now },
    });
    await tx.teamMembership.create({
      data: {
        teamId,
        competitionId,
        userId: applicantId,
        role: 'MEMBER',
        applicationId,
        joinedAt: now,
      },
    });
    const filled = post.slotsFilled + 1 === post.slotsTotal;
    await tx.recruitmentPost.update({
      where: { id: postId },
      data: { slotsFilled: { increment: 1 }, status: filled ? 'FILLED' : 'OPEN', updatedAt: now },
    });
    await recordNotifications(tx, [
      {
        recipientId: applicantId,
        actorId,
        type: 'APPLICATION_ACCEPTED',
        applicationId,
      },
    ]);
    if (filled) {
      await closePendingApplications(tx, { postId }, 'POST_FILLED', now, actorId);
    }
    await closePendingApplications(
      tx,
      { applicantId, post: { team: { competitionId } } },
      'ALREADY_IN_TEAM',
      now,
      actorId,
    );
  }
}
