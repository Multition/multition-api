import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ApplicationClosedReason } from '../generated/prisma/enums.js';
import { ApiProblem } from '../http/api-problem.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import { postInclude, toPost } from './recruitment-post.mapper.js';

export async function closePendingApplications(
  tx: Prisma.TransactionClient,
  where: Prisma.ApplicationWhereInput,
  reason: ApplicationClosedReason,
  resolvedAt: Date,
  actorId: string | null,
) {
  // Only notify applications this transaction actually transitioned from PENDING.
  const applications = await tx.application.updateManyAndReturn({
    where: { ...where, status: 'PENDING' },
    data: { status: 'CLOSED', closedReason: reason, resolvedAt },
    select: { id: true, applicantId: true },
  });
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

export async function expirePost(
  tx: Prisma.TransactionClient,
  postId: string,
  closesAt: Date,
  now: Date,
) {
  await tx.recruitmentPost.update({
    where: { id: postId },
    data: { status: 'EXPIRED', updatedAt: now },
  });
  await closePendingApplications(tx, { postId }, 'POST_EXPIRED', closesAt, null);
}

/** The caller must hold the team write lock while calculating and consuming this allowance. */
export async function ensureRecruitmentCapacity(
  tx: Prisma.TransactionClient,
  teamId: string,
  requestedSeats: number,
  now: Date,
  excludePostId?: string,
) {
  const team = await tx.team.findUniqueOrThrow({
    where: { id: teamId },
    select: {
      targetTeamSize: true,
      _count: { select: { memberships: { where: { endedAt: null } } } },
    },
  });
  const posts = await tx.recruitmentPost.findMany({
    where: {
      teamId,
      id: excludePostId === undefined ? undefined : { not: excludePostId },
      status: 'OPEN',
    },
    orderBy: { id: 'asc' },
  });
  let reservedSeats = 0;
  for (const post of posts) {
    if (post.closesAt <= now) {
      await expirePost(tx, post.id, post.closesAt, now);
    } else {
      reservedSeats += post.slotsTotal - post.slotsFilled;
    }
  }
  const available = team.targetTeamSize - team._count.memberships - reservedSeats;
  if (requestedSeats > available) {
    throw new ApiProblem({
      status: 409,
      code: 'TEAM_CAPACITY_EXCEEDED',
      title: 'Team recruitment capacity exceeded',
      detail: 'The requested seats exceed the remaining team capacity.',
    });
  }
}

export async function getManagedPost(
  tx: Prisma.TransactionClient,
  postId: string,
  now: Date,
): Promise<components['schemas']['ManagedRecruitmentPost']> {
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
