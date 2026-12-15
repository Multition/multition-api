import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import type { AuthenticatedUser } from '../auth/supabase-token-verifier.js';
import { DatabaseService } from '../database.service.js';

export type Me = components['schemas']['Me'];

@Injectable()
export class ProfilesService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async getMe(auth: AuthenticatedUser): Promise<Me> {
    const profile = await this.database.userProfile.findUnique({
      where: { userId: auth.userId },
      include: {
        skills: { orderBy: [{ position: 'asc' }, { skillName: 'asc' }], select: { skillName: true } },
        interests: { orderBy: { category: 'asc' }, select: { category: true } },
        evidence: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: { kind: true, label: true, description: true, url: true },
        },
        cvDocuments: {
          where: { retiredAt: null },
          select: { id: true, fileName: true, sizeBytes: true, uploadedAt: true },
        },
      },
    });
    if (!profile) return { ...auth, profile: null, cv: null };

    const { availabilityMode, minHoursPerWeek, maxHoursPerWeek } = profile;
    const cv = profile.cvDocuments[0];
    return {
      ...auth,
      profile: {
        userId: profile.userId,
        avatarUrl: profile.avatarUrl,
        updatedAt: profile.updatedAt.toISOString(),
        data: {
          displayName: profile.displayName,
          school: profile.school,
          bio: profile.bio,
          desiredRole: profile.desiredRole,
          availability: availabilityMode !== null && minHoursPerWeek !== null && maxHoursPerWeek !== null
            ? { mode: availabilityMode, minHoursPerWeek, maxHoursPerWeek }
            : null,
          goal: profile.goal,
          skills: profile.skills.map(({ skillName }) => skillName),
          interests: profile.interests.map(({ category }) => category),
          evidence: profile.evidence,
        },
      },
      cv: cv ? { ...cv, uploadedAt: cv.uploadedAt.toISOString() } : null,
    };
  }
}
