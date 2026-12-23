import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';
import { toUserSummary, userSummarySelect } from '../messaging/mappers.js';
import { competitionReferenceSelect } from '../recruitment/recruitment-post.mapper.js';

export const applicationInclude = {
  applicant: { select: userSummarySelect },
  cv: { select: { retiredAt: true } },
  membership: { select: { endedAt: true } },
  post: {
    select: {
      id: true,
      role: true,
      status: true,
      closesAt: true,
      team: {
        select: {
          id: true,
          name: true,
          competition: { select: competitionReferenceSelect },
          memberships: {
            where: { role: 'CAPTAIN', endedAt: null },
            select: { userId: true },
          },
        },
      },
    },
  },
} satisfies Prisma.ApplicationInclude;

export type ApplicationRecord = Prisma.ApplicationGetPayload<{
  include: typeof applicationInclude;
}>;

export function toApplication(
  record: ApplicationRecord,
  viewerId: string,
  now: Date,
): components['schemas']['Application'] {
  const post = record.post;
  const expired =
    record.status === 'PENDING' &&
    (post.status === 'EXPIRED' || (post.status === 'OPEN' && post.closesAt <= now));
  const status = expired ? 'CLOSED' : record.status;
  const cvShared = record.cvId !== null && record.cv !== null && record.cv.retiredAt === null;
  const isApplicant = record.applicantId === viewerId;
  const isCaptain = post.team.memberships.some(({ userId }) => userId === viewerId);
  const canReviewCv =
    isCaptain && status === 'PENDING' && post.status === 'OPEN' && post.closesAt > now;
  return {
    id: record.id,
    post: {
      id: post.id,
      role: post.role,
      team: { id: post.team.id, name: post.team.name },
      competition: post.team.competition,
    },
    applicant: toUserSummary(record.applicant),
    status,
    closedReason: expired ? 'POST_EXPIRED' : record.closedReason,
    message: record.message,
    cvShared,
    canDownloadCv: cvShared && (isApplicant || canReviewCv),
    createdAt: record.createdAt.toISOString(),
    resolvedAt: (expired ? post.closesAt : record.resolvedAt)?.toISOString() ?? null,
    membershipEndedAt: record.membership?.endedAt?.toISOString() ?? null,
  };
}
