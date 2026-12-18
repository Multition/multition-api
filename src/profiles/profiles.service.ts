import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import type { AuthenticatedUser } from '../auth/supabase-token-verifier.js';
import { DatabaseService } from '../database.service.js';
import { ApiProblem } from '../http/api-problem.js';
import type { ProfileInputDto } from './profile-input.dto.js';
import { mapProfile, profileInclude } from './profile.mapper.js';

export type Me = components['schemas']['Me'];

@Injectable()
export class ProfilesService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async getMe(auth: AuthenticatedUser): Promise<Me> {
    // Prisma reads these relations in separate queries; keep one profile snapshot.
    const profile = await this.database.$transaction(
      (tx) =>
        tx.userProfile.findUnique({
          where: { userId: auth.userId },
          include: {
            ...profileInclude,
            cvDocuments: {
              where: { retiredAt: null },
              select: { id: true, fileName: true, sizeBytes: true, uploadedAt: true },
            },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (!profile) return { ...auth, profile: null, cv: null };

    const cv = profile.cvDocuments[0];
    return {
      ...auth,
      profile: mapProfile(profile),
      cv: cv ? { ...cv, uploadedAt: cv.uploadedAt.toISOString() } : null,
    };
  }

  async getProfile(userId: string) {
    const profile = await this.database.$transaction(
      (tx) =>
        tx.userProfile.findUnique({
          where: { userId },
          include: profileInclude,
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (!profile) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Profile not found',
        detail: 'The requested member profile is unavailable.',
      });
    }
    return mapProfile(profile);
  }

  async saveProfile(userId: string, input: ProfileInputDto) {
    const { availability } = input;
    if (availability && availability.minHoursPerWeek > availability.maxHoursPerWeek) {
      throw new ApiProblem({
        status: 422,
        code: 'VALIDATION_FAILED',
        title: 'Invalid availability',
        detail: 'The minimum weekly hours must not exceed the maximum.',
        errors: [
          { field: 'availability.maxHoursPerWeek', message: 'Must be at least minHoursPerWeek.' },
        ],
      });
    }

    const data = {
      displayName: input.displayName,
      school: input.school,
      bio: input.bio,
      desiredRole: input.desiredRole,
      availabilityMode: availability?.mode ?? null,
      minHoursPerWeek: availability?.minHoursPerWeek ?? null,
      maxHoursPerWeek: availability?.maxHoursPerWeek ?? null,
      goal: input.goal,
    };
    const skills = input.skills.map((skillName, position) => ({ skillName, position }));
    const interests = input.interests.map((category) => ({ category }));
    const evidence = input.evidence.map((item, position) => ({
      ...item,
      description: item.description ?? null,
      position,
    }));
    const accountId = userId.toLowerCase();

    return this.database.$transaction(
      async (tx) => {
        // A row lock cannot serialize the first writes before a profile exists.
        const lockKey = `profile:${accountId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const existing = await tx.userProfile.findUnique({
          where: { userId: accountId },
          select: { userId: true },
        });
        const profile = await tx.userProfile.upsert({
          where: { userId: accountId },
          create: {
            userId: accountId,
            ...data,
            skills: { create: skills },
            interests: { create: interests },
            evidence: { create: evidence },
          },
          update: {
            ...data,
            skills: { deleteMany: {}, create: skills },
            interests: { deleteMany: {}, create: interests },
            evidence: { deleteMany: {}, create: evidence },
          },
          include: profileInclude,
        });
        return { status: existing ? 200 : 201, body: mapProfile(profile) };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
