import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import type { UpdateRecruitmentPostDto } from './dto/update-recruitment-post.dto.js';
import {
  ensureRecruitmentCapacity,
  closePendingApplications,
  expirePost,
  getManagedPost,
} from './recruitment-post-lifecycle.js';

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
          await expirePost(tx, post.id, post.closesAt, now);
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
          await ensureRecruitmentCapacity(
            tx,
            post.teamId,
            input.slotsTotal - post.slotsFilled,
            now,
            postId,
          );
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
        return { body: await getManagedPost(tx, postId, now) };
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
          return { body: await getManagedPost(tx, postId, now) };
        }
        if (post.status !== 'OPEN') {
          throw postNotOpen();
        }
        if (post.closesAt <= now) {
          await expirePost(tx, postId, post.closesAt, now);
          return { expired: true as const };
        }
        await tx.recruitmentPost.update({
          where: { id: postId },
          data: { status: 'CLOSED', updatedAt: now },
        });
        await closePendingApplications(tx, { postId }, 'POST_CLOSED', now, userId);
        return { body: await getManagedPost(tx, postId, now) };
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
}
