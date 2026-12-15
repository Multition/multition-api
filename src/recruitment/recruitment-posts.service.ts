import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import type { RecruitmentPostQueryDto } from './dto/recruitment-post-query.dto.js';

type RecruitmentPost = components['schemas']['RecruitmentPost'];
type RecruitmentPostPage = components['schemas']['RecruitmentPostPage'];
type RecruitmentPostDetail = components['schemas']['RecruitmentPostDetail'];

const postInclude = {
  requiredSkills: {
    orderBy: [{ position: 'asc' }, { skillName: 'asc' }],
    select: { skillName: true },
  },
  team: {
    select: {
      id: true,
      name: true,
      competitionId: true,
      targetTeamSize: true,
      competition: {
        select: {
          id: true,
          title: true,
          category: true,
          coverImageUrl: true,
          verificationStatus: true,
          reviewReason: true,
        },
      },
      memberships: {
        where: { role: 'CAPTAIN', endedAt: null },
        select: { user: { select: { userId: true, displayName: true, avatarUrl: true } } },
      },
      _count: { select: { memberships: { where: { endedAt: null } } } },
    },
  },
} satisfies Prisma.RecruitmentPostInclude;

type PostRecord = Prisma.RecruitmentPostGetPayload<{ include: typeof postInclude }>;

const positionSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

function toPost(record: PostRecord, now: Date): RecruitmentPost {
  const captain = record.team.memberships[0]?.user;
  if (!captain) {
    throw new Error('A recruitment post must belong to a team with an active captain.');
  }
  const status = record.status === 'OPEN' && record.closesAt <= now ? 'EXPIRED' : record.status;

  return {
    id: record.id,
    role: record.role,
    team: { id: record.team.id, name: record.team.name },
    competition: record.team.competition,
    captain: { id: captain.userId, displayName: captain.displayName, avatarUrl: captain.avatarUrl },
    confirmedMemberCount: record.team._count.memberships,
    targetTeamSize: record.team.targetTeamSize,
    description: record.description,
    requiredSkills: record.requiredSkills.map(({ skillName }) => skillName),
    commitment: {
      mode: record.commitmentMode,
      minHoursPerWeek: record.minHoursPerWeek,
      maxHoursPerWeek: record.maxHoursPerWeek,
    },
    goal: record.goal,
    slotsTotal: record.slotsTotal,
    slotsFilled: record.slotsFilled,
    slotsRemaining: status === 'OPEN' ? record.slotsTotal - record.slotsFilled : 0,
    status,
    moderationClosedReason: record.moderationClosedReason,
    closesAt: record.closesAt.toISOString(),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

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
            applications: { where: { applicantId: userId }, select: { id: true } },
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
        return { ...post, viewer: { applicationId, applyBlockedReason } };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
