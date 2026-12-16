import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma, type Competition } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { normalizeOfficialUrl } from '../lib/competition-url.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import { closePendingApplications, expirePost } from '../recruitment/recruitment-post-lifecycle.js';
import { CompetitionReviewService } from './competition-review.service.js';
import type {
  CompetitionCorrectionsDto,
  CompetitionReviewDto,
} from './dto/competition-review.dto.js';

type PreparedCorrections = Omit<CompetitionCorrectionsDto, 'registrationDeadlineAt'> & {
  registrationDeadlineAt?: Date | null;
  normalizedOfficialUrl?: string;
};

function invalidField(field: string, message: string) {
  return new ApiProblem({
    status: 422,
    code: 'VALIDATION_FAILED',
    title: 'Validation failed',
    detail: 'Check the supplied fields.',
    errors: [{ field, message }],
  });
}

function prepareCorrections(input?: CompetitionCorrectionsDto): PreparedCorrections {
  const { registrationDeadlineAt, ...fields } = input ?? {};
  const corrections: PreparedCorrections = { ...fields };
  if (registrationDeadlineAt !== undefined) {
    corrections.registrationDeadlineAt =
      registrationDeadlineAt === null ? null : new Date(registrationDeadlineAt);
  }
  if (corrections.officialUrl !== undefined) {
    try {
      corrections.normalizedOfficialUrl = normalizeOfficialUrl(corrections.officialUrl);
      if (corrections.normalizedOfficialUrl.length > 2048) {
        throw new Error('Normalized URL exceeds the database field length.');
      }
    } catch {
      throw invalidField(
        'changes.officialUrl',
        'Supply an HTTPS URL without credentials, at most 2048 characters after normalization.',
      );
    }
  }
  return corrections;
}

function matchesCorrections(record: Competition, corrections: PreparedCorrections) {
  for (const [key, value] of Object.entries(corrections)) {
    if (value === undefined) {
      continue;
    }
    const current = record[key as keyof PreparedCorrections];
    if (value instanceof Date) {
      if (!(current instanceof Date) || current.getTime() !== value.getTime()) {
        return false;
      }
    } else if (current !== value) {
      return false;
    }
  }
  return true;
}

function isReplay(
  record: Competition,
  input: CompetitionReviewDto,
  corrections: PreparedCorrections,
) {
  switch (input.action) {
    case 'VERIFY':
    case 'UPDATE':
      return record.verificationStatus === 'VERIFIED' && matchesCorrections(record, corrections);
    case 'REJECT':
      return record.verificationStatus === 'REJECTED' && record.reviewReason === input.reason;
  }
}

@Injectable()
export class CompetitionModerationService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CompetitionReviewService) private readonly reviews: CompetitionReviewService,
  ) {}

  resolve(
    actorId: string,
    competitionId: string,
    input: CompetitionReviewDto,
  ): Promise<components['schemas']['CompetitionReview']> {
    const corrections = prepareCorrections(input.changes);
    return this.database.$transaction(
      async (tx) => {
        if (corrections.normalizedOfficialUrl !== undefined) {
          // Proposals take this URL lock before the competition row; corrections must do likewise.
          const sourceLockKey = `competition-source-url:${corrections.normalizedOfficialUrl}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sourceLockKey}, 0))`;
        }
        await tx.$queryRaw`
          SELECT competition_id FROM competition
          WHERE competition_id = ${competitionId}::uuid FOR UPDATE
        `;
        const record = await tx.competition.findUnique({ where: { id: competitionId } });
        if (!record) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Competition not found',
            detail: 'The requested competition is unavailable.',
          });
        }
        if (isReplay(record, input, corrections)) {
          return this.reviews.getCompetitionReview(record.id, tx);
        }
        const expectedStatus = input.action === 'UPDATE' ? 'VERIFIED' : 'PENDING_VERIFICATION';
        if (record.verificationStatus !== expectedStatus) {
          throw new ApiProblem({
            status: 409,
            code: 'COMPETITION_REVIEW_RESOLVED',
            title: 'Competition review already resolved',
            detail: 'Reload the current review. Use UPDATE to change a verified competition.',
          });
        }
        // Publication shares the competition lock before locking a team. Lock all affected teams
        // before taking post locks, in the same order as recruitment management.
        await tx.$queryRaw`
          SELECT team_id FROM team WHERE competition_id = ${record.id}::uuid
          ORDER BY team_id FOR UPDATE
        `;
        if (input.action !== 'REJECT') {
          await this.validateCorrections(tx, record, corrections);
        }
        await tx.$queryRaw`
          SELECT p.post_id FROM recruitment_post p JOIN team t ON t.team_id = p.team_id
          WHERE t.competition_id = ${record.id}::uuid ORDER BY p.post_id FOR UPDATE OF p
        `;
        const now = new Date();
        const expiredPosts = await tx.recruitmentPost.findMany({
          where: { team: { competitionId: record.id }, status: 'OPEN', closesAt: { lte: now } },
          orderBy: { id: 'asc' },
        });
        for (const post of expiredPosts) {
          await expirePost(tx, post.id, post.closesAt, now);
        }
        if (input.action === 'REJECT') {
          await tx.recruitmentPost.updateMany({
            where: { team: { competitionId: record.id }, status: 'OPEN' },
            data: {
              status: 'CLOSED',
              moderationClosedReason: 'COMPETITION_REJECTED',
              updatedAt: now,
            },
          });
          await closePendingApplications(
            tx,
            { post: { team: { competitionId: record.id } } },
            'COMPETITION_REJECTED',
            now,
            actorId,
          );
          await tx.competition.update({
            where: { id: record.id },
            data: { verificationStatus: 'REJECTED', reviewReason: input.reason, updatedAt: now },
          });
        } else {
          await tx.competition.update({
            where: { id: record.id },
            data: { ...corrections, verificationStatus: 'VERIFIED', updatedAt: now },
          });
        }
        if (input.action !== 'UPDATE') {
          await this.notifyCaptains(tx, record.id, actorId, input.action);
        }
        return this.reviews.getCompetitionReview(record.id, tx);
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async validateCorrections(
    tx: Prisma.TransactionClient,
    record: Competition,
    corrections: PreparedCorrections,
  ) {
    const minimum =
      corrections.minTeamSize === undefined ? record.minTeamSize : corrections.minTeamSize;
    const maximum =
      corrections.maxTeamSize === undefined ? record.maxTeamSize : corrections.maxTeamSize;
    if (minimum !== null && maximum !== null && minimum > maximum) {
      throw invalidField(
        'changes.minTeamSize',
        'The minimum team size must not exceed the maximum.',
      );
    }
    const conflicts: Prisma.TeamWhereInput[] = [];
    if (minimum !== null) {
      conflicts.push({ targetTeamSize: { lt: minimum } });
    }
    if (maximum !== null) {
      conflicts.push({ targetTeamSize: { gt: maximum } });
    }
    if (conflicts.length > 0) {
      const team = await tx.team.findFirst({
        where: { competitionId: record.id, OR: conflicts },
        select: { targetTeamSize: true },
      });
      if (team) {
        const field =
          minimum !== null && team.targetTeamSize < minimum ? 'minTeamSize' : 'maxTeamSize';
        throw invalidField(
          `changes.${field}`,
          'The size limits must include the existing teams’ target sizes.',
        );
      }
    }
    if (corrections.normalizedOfficialUrl !== undefined) {
      const duplicate = await tx.competition.findFirst({
        where: {
          id: { not: record.id },
          normalizedOfficialUrl: corrections.normalizedOfficialUrl,
          verificationStatus: { in: ['VERIFIED', 'PENDING_VERIFICATION'] },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ApiProblem({
          status: 409,
          code: 'COMPETITION_ALREADY_EXISTS',
          title: 'Competition already exists',
          detail: 'The source URL belongs to another pending or verified competition.',
          resource: { kind: 'COMPETITION', id: duplicate.id },
        });
      }
    }
  }

  private async notifyCaptains(
    tx: Prisma.TransactionClient,
    competitionId: string,
    actorId: string,
    action: 'VERIFY' | 'REJECT',
  ) {
    const captains = await tx.$queryRaw<{ recipientId: string; recruitmentPostId: string }[]>`
      SELECT m.user_id AS "recipientId", latest.post_id AS "recruitmentPostId"
      FROM team t
      JOIN team_membership m ON m.team_id = t.team_id AND m.role = 'CAPTAIN' AND m.ended_at IS NULL
      JOIN LATERAL (
        SELECT post_id FROM recruitment_post WHERE team_id = t.team_id
        ORDER BY created_at DESC, post_id DESC LIMIT 1
      ) latest ON true
      WHERE t.competition_id = ${competitionId}::uuid
    `;
    const notificationType = action === 'VERIFY' ? 'COMPETITION_VERIFIED' : 'COMPETITION_REJECTED';
    await recordNotifications(
      tx,
      captains.map((captain) => ({
        ...captain,
        actorId,
        type: notificationType,
      })),
    );
  }
}
