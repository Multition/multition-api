import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import {
  Prisma,
  type RecruitmentPost as RecruitmentPostRecord,
} from '../generated/prisma/client.js';
import type { ApplicationClosedReason } from '../generated/prisma/enums.js';
import { ApiProblem } from '../http/api-problem.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import type { UpdateRecruitmentPostDto } from './dto/update-recruitment-post.dto.js';
import { postInclude, toPost } from './recruitment-post.mapper.js';

type ManagedPost = components['schemas']['ManagedRecruitmentPost'];

function postNotOpen() {
  return new ApiProblem({
    status: 409,
    code: 'POST_NOT_OPEN',
    title: 'Recruitment post is not open',
    detail: 'Only an open recruitment post can be changed or closed.',
  });
}

@Injectable()
export class RecruitmentPostManagementService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async editPost(
    userId: string,
    postId: string,
    input: UpdateRecruitmentPostDto,
  ): Promise<ManagedPost> {
    const result = await this.database.$transaction(
      async (tx) => {
        const post = await this.lockPostForCaptain(tx, userId, postId);
        const now = new Date();
        if (post.status !== 'OPEN') {
          throw postNotOpen();
        }
        if (post.closesAt <= now) {
          await this.expirePost(tx, post.id, post.closesAt, now);
          return { expired: true as const };
        }
        const hasApplications = (await tx.application.count({ where: { postId } })) > 0;
        const changesLockedField =
          (input.role !== undefined && input.role !== post.role) ||
          (input.slotsTotal !== undefined && input.slotsTotal !== post.slotsTotal);
        if (hasApplications && changesLockedField) {
          throw new ApiProblem({
            status: 409,
            code: 'POST_FIELDS_LOCKED',
            title: 'Recruitment fields are locked',
            detail: 'Role and seat count cannot change after an application has been submitted.',
          });
        }
        if (input.closesAt !== undefined && new Date(input.closesAt) <= now) {
          throw new ApiProblem({
            status: 422,
            code: 'VALIDATION_FAILED',
            title: 'Validation failed',
            detail: 'Check the supplied fields.',
            errors: [
              { field: 'closesAt', message: 'The recruitment deadline must be in the future.' },
            ],
          });
        }
        if (input.slotsTotal !== undefined && input.slotsTotal !== post.slotsTotal) {
          await this.checkSeatAllowance(tx, post, input.slotsTotal, now);
        }
        await tx.recruitmentPost.update({
          where: { id: postId },
          data: {
            role: input.role,
            slotsTotal: input.slotsTotal,
            description: input.description,
            goal: input.goal,
            closesAt: input.closesAt === undefined ? undefined : new Date(input.closesAt),
            commitmentMode: input.commitment?.mode,
            minHoursPerWeek: input.commitment?.minHoursPerWeek,
            maxHoursPerWeek: input.commitment?.maxHoursPerWeek,
            updatedAt: now,
          },
        });
        if (input.requiredSkills !== undefined) {
          await tx.recruitmentPostSkill.deleteMany({ where: { postId } });
          await tx.recruitmentPostSkill.createMany({
            data: input.requiredSkills.map((skillName, position) => ({
              postId,
              skillName,
              position,
            })),
          });
        }
        return { body: await this.getManagedPost(tx, postId, now) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    // Expiry is committed even though the requested edit is no longer allowed.
    if ('expired' in result) {
      throw postNotOpen();
    }
    return result.body;
  }

  async closePost(userId: string, postId: string): Promise<ManagedPost> {
    const result = await this.database.$transaction(
      async (tx) => {
        const post = await this.lockPostForCaptain(tx, userId, postId);
        const now = new Date();
        if (post.status === 'CLOSED' && post.moderationClosedReason === null) {
          return { body: await this.getManagedPost(tx, postId, now) };
        }
        if (post.status !== 'OPEN') {
          throw postNotOpen();
        }
        if (post.closesAt <= now) {
          await this.expirePost(tx, postId, post.closesAt, now);
          return { expired: true as const };
        }
        await tx.recruitmentPost.update({
          where: { id: postId },
          data: { status: 'CLOSED', updatedAt: now },
        });
        await this.closePendingApplications(tx, postId, 'POST_CLOSED', now, userId);
        return { body: await this.getManagedPost(tx, postId, now) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    if ('expired' in result) {
      throw postNotOpen();
    }
    return result.body;
  }

  private async lockPostForCaptain(tx: Prisma.TransactionClient, userId: string, postId: string) {
    const reference = await tx.recruitmentPost.findUnique({
      where: { id: postId },
      select: { teamId: true },
    });
    if (!reference) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Recruitment post not found',
        detail: 'The requested recruitment post is unavailable.',
      });
    }
    // Lock the team before its posts: edits to different posts must share the same seat allowance.
    await tx.$queryRaw`SELECT team_id FROM team WHERE team_id = ${reference.teamId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT post_id FROM recruitment_post WHERE post_id = ${postId}::uuid FOR UPDATE`;
    const captain = await tx.teamMembership.findFirst({
      where: { teamId: reference.teamId, userId, role: 'CAPTAIN', endedAt: null },
      select: { id: true },
    });
    if (!captain) {
      throw new ApiProblem({
        status: 403,
        code: 'FORBIDDEN',
        title: 'Captain permission required',
        detail: 'Only the current team captain can manage this recruitment post.',
      });
    }
    return tx.recruitmentPost.findUniqueOrThrow({ where: { id: postId } });
  }

  private async expirePost(
    tx: Prisma.TransactionClient,
    postId: string,
    closesAt: Date,
    now: Date,
  ) {
    await tx.recruitmentPost.update({
      where: { id: postId },
      data: { status: 'EXPIRED', updatedAt: now },
    });
    await this.closePendingApplications(tx, postId, 'POST_EXPIRED', closesAt, null);
  }

  private async checkSeatAllowance(
    tx: Prisma.TransactionClient,
    post: RecruitmentPostRecord,
    slotsTotal: number,
    now: Date,
  ) {
    const team = await tx.team.findUniqueOrThrow({
      where: { id: post.teamId },
      select: {
        targetTeamSize: true,
        _count: { select: { memberships: { where: { endedAt: null } } } },
      },
    });
    const otherPosts = await tx.recruitmentPost.findMany({
      where: { teamId: post.teamId, id: { not: post.id }, status: 'OPEN' },
      orderBy: { id: 'asc' },
    });
    let reservedSeats = 0;
    for (const other of otherPosts) {
      if (other.closesAt <= now) {
        await this.expirePost(tx, other.id, other.closesAt, now);
      } else {
        reservedSeats += other.slotsTotal - other.slotsFilled;
      }
    }
    const remainingSeats = slotsTotal - post.slotsFilled;
    if (remainingSeats + reservedSeats + team._count.memberships > team.targetTeamSize) {
      throw new ApiProblem({
        status: 409,
        code: 'TEAM_CAPACITY_EXCEEDED',
        title: 'Team recruitment capacity exceeded',
        detail: 'The requested seats exceed the remaining team capacity.',
      });
    }
  }

  private async closePendingApplications(
    tx: Prisma.TransactionClient,
    postId: string,
    reason: ApplicationClosedReason,
    resolvedAt: Date,
    actorId: string | null,
  ) {
    // RETURNING limits notifications to the applications this transaction actually resolved.
    const applications = await tx.$queryRaw<{ id: string; applicantId: string }[]>(Prisma.sql`
      UPDATE application SET status = 'CLOSED', closed_reason = ${reason}::application_closed_reason,
                             resolved_at = ${resolvedAt}
       WHERE post_id = ${postId}::uuid AND status = 'PENDING'
       RETURNING application_id AS id, applicant_id AS "applicantId"
    `);
    await recordNotifications(
      tx,
      applications.map((application) => ({
        recipientId: application.applicantId,
        actorId,
        type: 'APPLICATION_CLOSED' as const,
        applicationId: application.id,
      })),
    );
  }

  private async getManagedPost(
    tx: Prisma.TransactionClient,
    postId: string,
    now: Date,
  ): Promise<ManagedPost> {
    const record = await tx.recruitmentPost.findUniqueOrThrow({
      where: { id: postId },
      include: postInclude,
    });
    const applications = await tx.application.groupBy({
      by: ['status'],
      where: { postId },
      _count: true,
    });
    return {
      ...toPost(record, now),
      hasApplications: applications.length > 0,
      pendingApplicationCount: applications.find(({ status }) => status === 'PENDING')?._count ?? 0,
    };
  }
}
