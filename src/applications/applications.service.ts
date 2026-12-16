import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { ApplicationStatus } from '../generated/prisma/enums.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import { applicationInclude, toApplication } from './application.mapper.js';
import type { ApplicationQueryDto } from './dto.js';

const positionSchema = z.strictObject({ createdAt: z.iso.datetime(), id: z.uuid() });
const readSnapshot = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };

function statusFilter(
  status: ApplicationStatus | undefined,
  now: Date,
): Prisma.ApplicationWhereInput {
  const expiredPost: Prisma.RecruitmentPostWhereInput = {
    OR: [{ status: 'EXPIRED' }, { status: 'OPEN', closesAt: { lte: now } }],
  };
  if (status === 'PENDING') {
    return { status, NOT: { post: expiredPost } };
  }
  if (status === 'CLOSED') {
    return { OR: [{ status }, { status: 'PENDING', post: expiredPost }] };
  }
  return { status };
}

@Injectable()
export class ApplicationsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  listMyApplications(userId: string, query: ApplicationQueryDto) {
    userId = userId.toLowerCase();
    return this.database.$transaction(
      (tx) => this.list(tx, userId, query, { applicantId: userId }),
      readSnapshot,
    );
  }

  listPostApplications(userId: string, postId: string, query: ApplicationQueryDto) {
    userId = userId.toLowerCase();
    return this.database.$transaction(async (tx) => {
      const post = await tx.recruitmentPost.findUnique({
        where: { id: postId },
        select: {
          team: {
            select: {
              memberships: {
                where: { userId, role: 'CAPTAIN', endedAt: null },
                select: { id: true },
              },
            },
          },
        },
      });
      if (!post) {
        throw new ApiProblem({
          status: 404,
          code: 'NOT_FOUND',
          title: 'Recruitment post not found',
          detail: 'The requested recruitment post is unavailable.',
        });
      }
      if (post.team.memberships.length === 0) {
        throw new ApiProblem({
          status: 403,
          code: 'FORBIDDEN',
          title: 'Captain permission required',
          detail: 'Only the current team captain can list applications for this post.',
        });
      }
      return this.list(tx, userId, query, { postId });
    }, readSnapshot);
  }

  getApplication(userId: string, applicationId: string) {
    return this.database.$transaction(
      (tx) => this.findAccessibleApplication(tx, userId.toLowerCase(), applicationId),
      readSnapshot,
    );
  }

  async findAccessibleApplication(
    tx: Prisma.TransactionClient,
    userId: string,
    applicationId: string,
  ): Promise<components['schemas']['Application']> {
    const record = await tx.application.findFirst({
      where: {
        id: applicationId,
        OR: [
          { applicantId: userId },
          { post: { team: { memberships: { some: { userId, role: 'CAPTAIN', endedAt: null } } } } },
        ],
      },
      include: applicationInclude,
    });
    if (!record) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Application not found',
        detail: 'The requested application is unavailable.',
      });
    }
    return toApplication(record, userId, new Date());
  }

  private async list(
    tx: Prisma.TransactionClient,
    userId: string,
    query: ApplicationQueryDto,
    scope: { postId: string } | { applicantId: string },
  ): Promise<components['schemas']['ApplicationPage']> {
    const now = new Date();
    const postId = 'postId' in scope ? scope.postId : undefined;
    const page = createCursorPage(
      query,
      {
        list: postId === undefined ? 'my-applications' : 'post-applications',
        userId,
        filters: { postId, status: query.status },
      },
      positionSchema,
    );
    const conditions: Prisma.ApplicationWhereInput[] = [statusFilter(query.status, now)];
    if (page.after) {
      const { createdAt, id } = page.after;
      conditions.push({
        OR: [
          { createdAt: { lt: new Date(createdAt) } },
          { createdAt: new Date(createdAt), id: { lt: id } },
        ],
      });
    }
    const records = await tx.application.findMany({
      where: { ...scope, AND: conditions },
      include: applicationInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.take,
    });
    const result = page.finish(records, ({ id, createdAt }) => ({
      id,
      createdAt: createdAt.toISOString(),
    }));
    return { ...result, items: result.items.map((record) => toApplication(record, userId, now)) };
  }
}
