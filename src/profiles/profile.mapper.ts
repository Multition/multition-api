import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';

export const profileInclude = {
  skills: { orderBy: [{ position: 'asc' }, { skillName: 'asc' }], select: { skillName: true } },
  interests: { orderBy: { category: 'asc' }, select: { category: true } },
  evidence: {
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { kind: true, label: true, description: true, url: true },
  },
} satisfies Prisma.UserProfileInclude;

type ProfileRow = Prisma.UserProfileGetPayload<{ include: typeof profileInclude }>;

export function mapProfile(profile: ProfileRow): components['schemas']['Profile'] {
  const { availabilityMode, minHoursPerWeek, maxHoursPerWeek } = profile;
  return {
    userId: profile.userId,
    avatarUrl: profile.avatarUrl,
    updatedAt: profile.updatedAt.toISOString(),
    data: {
      displayName: profile.displayName,
      school: profile.school,
      bio: profile.bio,
      desiredRole: profile.desiredRole,
      availability:
        availabilityMode !== null && minHoursPerWeek !== null && maxHoursPerWeek !== null
          ? { mode: availabilityMode, minHoursPerWeek, maxHoursPerWeek }
          : null,
      goal: profile.goal,
      skills: profile.skills.map(({ skillName }) => skillName),
      interests: profile.interests.map(({ category }) => category),
      evidence: profile.evidence,
    },
  };
}
