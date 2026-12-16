import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ApplicationStatus } from '../generated/prisma/enums.js';

export const competitionReferenceSelect = {
  id: true,
  title: true,
  category: true,
  coverImageUrl: true,
  verificationStatus: true,
  reviewReason: true,
} satisfies Prisma.CompetitionSelect;

export const postInclude = {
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
      competition: { select: competitionReferenceSelect },
      memberships: {
        where: { role: 'CAPTAIN', endedAt: null },
        select: { user: { select: { userId: true, displayName: true, avatarUrl: true } } },
      },
      _count: { select: { memberships: { where: { endedAt: null } } } },
    },
  },
} satisfies Prisma.RecruitmentPostInclude;

type PostRecord = Prisma.RecruitmentPostGetPayload<{ include: typeof postInclude }>;

export function toPost(record: PostRecord, now: Date): components['schemas']['RecruitmentPost'] {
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

export function toManagedPost(
  record: PostRecord,
  now: Date,
  counts: { status: ApplicationStatus; _count: number }[],
): components['schemas']['ManagedRecruitmentPost'] {
  const post = toPost(record, now);
  return {
    ...post,
    hasApplications: counts.length > 0,
    pendingApplicationCount: post.status === 'OPEN'
      ? counts.find(({ status }) => status === 'PENDING')?._count ?? 0
      : 0,
  };
}
