import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { applicationBlockingResubmission } from '../applications/application-eligibility.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import type { RecruitmentPostQueryDto } from './dto/recruitment-post-query.dto.js';
import { postInclude, toPost } from './recruitment-post.mapper.js';

type RecruitmentPostPage = components['schemas']['RecruitmentPostPage'];
type RecruitmentPostDetail = components['schemas']['RecruitmentPostDetail'];

const positionSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

@Injectable()
export class RecruitmentPostsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async listRecruitmentPosts(
    userId: string,
    query: RecruitmentPostQueryDto,
  ): Promise<RecruitmentPostPage> {
    const keyword = query.q ?? '';
    const competitionId = query.competitionId?.toLowerCase();
    const now = new Date();
    const page = createCursorPage(
      query,
      {
        list: 'recruitment-posts',
        userId,
        filters: { q: keyword, competitionId: competitionId ?? null },
      },
      positionSchema,
    );
    const conditions = [
      Prisma.sql`p.status = 'OPEN'`,
      Prisma.sql`p.closes_at > ${now}`,
      Prisma.sql`p.slots_filled < p.slots_total`,
      Prisma.sql`c.verification_status IN ('VERIFIED', 'PENDING_VERIFICATION')`,
    ];
    if (competitionId !== undefined) {
      conditions.push(Prisma.sql`t.competition_id = ${competitionId}::uuid`);
    }
    if (keyword !== '') {
      // Keep user input literal while reusing the database's Vietnamese search folding.
      const escapedKeyword = keyword.replace(/[\\%_]/g, '\\$&');
      const pattern = Prisma.sql`'%' || multition_search_fold(${escapedKeyword}) || '%'`;
      conditions.push(Prisma.sql`(
        multition_search_fold(t.name) LIKE ${pattern}
        OR multition_search_fold(p.role) LIKE ${pattern}
        OR multition_search_fold(c.title) LIKE ${pattern}
        OR EXISTS (
          SELECT 1 FROM recruitment_post_skill s
           WHERE s.post_id = p.post_id AND multition_search_fold(s.skill_name) LIKE ${pattern}
        )
      )`);
    }
    if (page.after !== undefined) {
      const { createdAt, id } = page.after;
      const afterCreatedAt = new Date(createdAt);
      conditions.push(Prisma.sql`(
        p.created_at < ${afterCreatedAt}
        OR (p.created_at = ${afterCreatedAt} AND p.post_id < ${id}::uuid)
      )`);
    }

    // Filtering and relation reads share a snapshot, including during competition review or a merge.
    return this.database.$transaction(
      async (tx) => {
        if (competitionId !== undefined) {
          const competition = await tx.competition.findFirst({
            where: { id: competitionId, verificationStatus: 'VERIFIED' },
            select: { id: true },
          });
          if (!competition) {
            throw new ApiProblem({
              status: 404,
              code: 'NOT_FOUND',
              title: 'Competition not found',
              detail: 'The requested competition is unavailable.',
            });
          }
        }
        const matches = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT p.post_id AS id
            FROM recruitment_post p
            JOIN team t ON t.team_id = p.team_id
            JOIN competition c ON c.competition_id = t.competition_id
           WHERE ${Prisma.join(conditions, ' AND ')}
           ORDER BY p.created_at DESC, p.post_id DESC
           LIMIT ${page.take}
        `);
        const records = await tx.recruitmentPost.findMany({
          where: { id: { in: matches.map(({ id }) => id) } },
          include: postInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        const result = page.finish(records, (record) => ({
          createdAt: record.createdAt.toISOString(),
          id: record.id,
        }));
        return { ...result, items: result.items.map((record) => toPost(record, now)) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async getRecruitmentPost(userId: string, postId: string): Promise<RecruitmentPostDetail> {
    const now = new Date();
    return this.database.$transaction(
      async (tx) => {
        const record = await tx.recruitmentPost.findUnique({
          where: { id: postId },
          include: {
            ...postInclude,
            _count: {
              select: { applications: { where: { applicantId: userId, status: 'WITHDRAWN' } } },
            },
            applications: {
              where: { applicantId: userId, ...applicationBlockingResubmission },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { id: true },
            },
          },
        });
        if (!record) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Recruitment post not found',
            detail: 'The requested recruitment post is unavailable.',
          });
        }
        const membership = await tx.teamMembership.findFirst({
          where: { userId, competitionId: record.team.competitionId, endedAt: null },
          select: { id: true },
        });
        const post = toPost(record, now);
        const applicationId = record.applications[0]?.id ?? null;
        let applyBlockedReason: RecruitmentPostDetail['viewer']['applyBlockedReason'] = null;
        if (applicationId !== null) {
          applyBlockedReason = 'APPLICATION_EXISTS';
        } else if (membership) {
          applyBlockedReason = 'ALREADY_IN_TEAM';
        } else if (post.status !== 'OPEN' || post.slotsRemaining === 0) {
          applyBlockedReason = 'POST_NOT_OPEN';
        }
        const canReapply = applyBlockedReason === null && record._count.applications > 0;
        return {
          ...post,
          viewer: { applicationId, applyBlockedReason, ...(canReapply && { canReapply }) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
