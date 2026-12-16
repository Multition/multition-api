import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import {
  competitionReferenceSelect,
  postInclude,
  toManagedPost,
} from '../recruitment/recruitment-post.mapper.js';
import type { ManagedPostsQueryDto, MyTeamsQueryDto } from './team-query.dto.js';

type Schemas = components['schemas'];
type MyTeam = Schemas['MyTeam'];
type TeamDetail = Schemas['TeamDetail'];
type ManagedRecruitmentPostPage = Schemas['ManagedRecruitmentPostPage'];

const membershipSelect = {
  id: true,
  role: true,
  joinedAt: true,
  user: { select: { userId: true, displayName: true, avatarUrl: true } },
  application: { select: { post: { select: { role: true } } } },
} satisfies Prisma.TeamMembershipSelect;

const teamSelect = {
  id: true,
  name: true,
  targetTeamSize: true,
  competition: { select: competitionReferenceSelect },
  conversation: { select: { conversationId: true } },
  _count: { select: { memberships: { where: { endedAt: null } } } },
} satisfies Prisma.TeamSelect;

const myTeamSelect = {
  ...membershipSelect,
  team: { select: teamSelect },
} satisfies Prisma.TeamMembershipSelect;

type MembershipRecord = Prisma.TeamMembershipGetPayload<{ select: typeof membershipSelect }>;
type MyTeamRecord = Prisma.TeamMembershipGetPayload<{ select: typeof myTeamSelect }>;

const membershipPosition = z.strictObject({ joinedAt: z.iso.datetime(), id: z.uuid() });
const postPosition = z.strictObject({ createdAt: z.iso.datetime(), id: z.uuid() });
const readSnapshot = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };

function toMembership(record: MembershipRecord): Schemas['TeamMembership'] {
  const { userId, displayName, avatarUrl } = record.user;
  return {
    id: record.id,
    user: { id: userId, displayName, avatarUrl },
    role: record.role,
    recruitedRole: record.application?.post.role ?? null,
    joinedAt: record.joinedAt.toISOString(),
  };
}

function toMyTeam(record: MyTeamRecord): MyTeam {
  const { id, name, competition, targetTeamSize, _count, conversation } = record.team;
  if (!conversation) throw new Error('A team must have a conversation.');
  return {
    team: { id, name, competition, targetTeamSize, confirmedMemberCount: _count.memberships },
    membership: toMembership(record),
    conversationId: conversation.conversationId,
  };
}

function teamNotFound() {
  return new ApiProblem({
    status: 404,
    code: 'NOT_FOUND',
    title: 'Team not found',
    detail: 'The requested team is unavailable.',
  });
}

function postStatusFilter(status: ManagedPostsQueryDto['status'], now: Date): Prisma.RecruitmentPostWhereInput {
  if (status === 'OPEN') return { status, closesAt: { gt: now } };
  if (status === 'EXPIRED') {
    return { OR: [{ status: 'EXPIRED' }, { status: 'OPEN', closesAt: { lte: now } }] };
  }
  return { status };
}

@Injectable()
export class TeamsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async listMyTeams(userId: string, query: MyTeamsQueryDto): Promise<Schemas['MyTeamPage']> {
    const competitionId = query.competitionId?.toLowerCase();
    const page = createCursorPage(query, {
      list: 'my-teams', userId, filters: { competitionId, role: query.role },
    }, membershipPosition);
    const after = page.after;

    const records = await this.database.$transaction((tx) => tx.teamMembership.findMany({
      where: {
        userId,
        endedAt: null,
        competitionId,
        role: query.role,
        OR: after && [
          { joinedAt: { lt: new Date(after.joinedAt) } },
          { joinedAt: new Date(after.joinedAt), id: { lt: after.id } },
        ],
      },
      select: myTeamSelect,
      orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
      take: page.take,
    }), readSnapshot);
    const result = page.finish(records, ({ id, joinedAt }) => ({ id, joinedAt: joinedAt.toISOString() }));
    return { items: result.items.map(toMyTeam), nextCursor: result.nextCursor };
  }

  async getTeam(userId: string, teamId: string): Promise<TeamDetail> {
    return this.database.$transaction(async (tx) => {
      const record = await tx.teamMembership.findFirst({
        where: { teamId, userId, endedAt: null },
        select: {
          ...membershipSelect,
          team: {
            select: {
              ...teamSelect,
              memberships: {
                where: { endedAt: null },
                select: membershipSelect,
                orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }, { id: 'asc' }],
              },
            },
          },
        },
      });
      if (!record) throw teamNotFound();
      const myTeam = toMyTeam(record);
      const { _sum } = await tx.recruitmentPost.aggregate({
        where: { teamId, ...postStatusFilter('OPEN', new Date()) },
        _sum: { slotsTotal: true, slotsFilled: true },
      });
      const openReservedSeats = (_sum.slotsTotal ?? 0) - (_sum.slotsFilled ?? 0);
      const availableToPublish = myTeam.team.targetTeamSize - myTeam.team.confirmedMemberCount - openReservedSeats;

      return {
        ...myTeam,
        members: record.team.memberships.map(toMembership),
        openReservedSeats,
        availableToPublish: Math.max(0, availableToPublish),
      };
    }, readSnapshot);
  }

  async listManagedPosts(userId: string, teamId: string, query: ManagedPostsQueryDto): Promise<ManagedRecruitmentPostPage> {
    return this.database.$transaction(async (tx) => {
      const membership = await tx.teamMembership.findFirst({
        where: { teamId, userId, endedAt: null },
        select: { role: true },
      });
      if (!membership) throw teamNotFound();
      if (membership.role !== 'CAPTAIN') {
        throw new ApiProblem({
          status: 403,
          code: 'FORBIDDEN',
          title: 'Captain permission required',
          detail: 'Only the current team captain can list managed recruitment posts.',
        });
      }

      const now = new Date();
      const page = createCursorPage(query, {
        list: 'managed-recruitment-posts', userId, filters: { teamId, status: query.status },
      }, postPosition);
      const after = page.after;
      const records = await tx.recruitmentPost.findMany({
        where: {
          teamId,
          AND: [
            postStatusFilter(query.status, now),
            after ? {
              OR: [
                { createdAt: { lt: new Date(after.createdAt) } },
                { createdAt: new Date(after.createdAt), id: { lt: after.id } },
              ],
            } : {},
          ],
        },
        include: postInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.take,
      });
      const result = page.finish(records, ({ id, createdAt }) => ({ id, createdAt: createdAt.toISOString() }));
      if (result.items.length === 0) return { items: [], nextCursor: null };
      const counts = await tx.application.groupBy({
        by: ['postId', 'status'],
        where: { postId: { in: result.items.map(({ id }) => id) } },
        _count: true,
      });
      const countsByPost = new Map<string, typeof counts>();
      for (const count of counts) {
        const group = countsByPost.get(count.postId) ?? [];
        group.push(count);
        countsByPost.set(count.postId, group);
      }
      return {
        items: result.items.map((post) => toManagedPost(post, now, countsByPost.get(post.id) ?? [])),
        nextCursor: result.nextCursor,
      };
    }, readSnapshot);
  }
}
