import { Inject, Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { CompetitionProposalsService } from '../competitions/competition-proposals.service.js';
import type { Competition, Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import type { PublishRecruitmentPostDto } from './dto/publish-recruitment-post.dto.js';
import {
  ensureRecruitmentCapacity,
  closePendingApplications,
  expirePost,
  getManagedPost,
} from './recruitment-post-lifecycle.js';

type ManagedPost = components['schemas']['ManagedRecruitmentPost'];

class TeamCompetitionChanged extends Error {}

@Injectable()
export class RecruitmentPostPublishingService {
  constructor(
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CompetitionProposalsService) private readonly proposals: CompetitionProposalsService,
  ) {}

  async publish(
    userId: string,
    key: unknown,
    input: PublishRecruitmentPostDto,
    requestHash: string,
  ) {
    try {
      return await this.publishOnce(userId, key, input, requestHash);
    } catch (error) {
      if (!(error instanceof TeamCompetitionChanged)) {
        throw error;
      }
      // A pending team can move once into a verified competition. Restart the entire transaction
      // so the retry never holds a stale source lock while acquiring the destination lock.
      return this.publishOnce(userId, key, input, requestHash);
    }
  }

  private publishOnce(
    userId: string,
    key: unknown,
    input: PublishRecruitmentPostDto,
    requestHash: string,
  ) {
    return this.idempotency.execute<ManagedPost>({
      userId,
      method: 'POST',
      path: '/v1/recruitment-posts',
      key,
      requestHash,
      resultKind: 'RECRUITMENT_POST',
      write: async (tx) => {
        const teamId = input.newTeam
          ? await this.createTeam(tx, userId, input.newTeam)
          : await this.lockExistingTeam(tx, userId, input.teamId!);
        await ensureRecruitmentCapacity(tx, teamId, input.post.slotsTotal, new Date());
        const now = new Date();
        const closesAt = new Date(input.post.closesAt);
        if (closesAt <= now) {
          throw new ApiProblem({
            status: 422,
            code: 'VALIDATION_FAILED',
            title: 'Validation failed',
            detail: 'Check the supplied fields.',
            errors: [
              {
                field: 'post.closesAt',
                message: 'The recruitment deadline must be in the future.',
              },
            ],
          });
        }
        const { commitment, requiredSkills, goal, ...post } = input.post;
        const record = await tx.recruitmentPost.create({
          data: {
            ...post,
            teamId,
            closesAt,
            goal: goal ?? null,
            commitmentMode: commitment.mode,
            minHoursPerWeek: commitment.minHoursPerWeek,
            maxHoursPerWeek: commitment.maxHoursPerWeek,
            createdAt: now,
            updatedAt: now,
            requiredSkills: {
              create: requiredSkills.map((skillName, position) => ({ skillName, position })),
            },
          },
        });
        return { id: record.id, body: await getManagedPost(tx, record.id, now) };
      },
      replay: async (tx, postId) => {
        const post = await tx.recruitmentPost.findUnique({ where: { id: postId } });
        if (!post) {
          throw new ApiProblem({
            status: 404,
            code: 'NOT_FOUND',
            title: 'Recruitment post not found',
            detail: 'The requested recruitment post is unavailable.',
          });
        }
        // Recheck the current captain, but do not require an open post on a replay.
        await this.lockExistingTeam(tx, userId, post.teamId, true);
        await tx.$queryRaw`SELECT post_id FROM recruitment_post WHERE post_id = ${postId}::uuid FOR UPDATE`;
        const current = await tx.recruitmentPost.findUniqueOrThrow({ where: { id: postId } });
        const now = new Date();
        if (current.status === 'OPEN' && current.closesAt <= now) {
          await expirePost(tx, postId, current.closesAt, now);
        }
        return getManagedPost(tx, postId, now);
      },
    });
  }

  private async lockExistingTeam(
    tx: Prisma.TransactionClient,
    userId: string,
    teamId: string,
    replay = false,
  ) {
    const reference = await tx.team.findUnique({
      where: { id: teamId },
      select: { competitionId: true },
    });
    if (!reference) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Team not found',
        detail: 'The requested team is unavailable.',
      });
    }
    // Take the competition before the team, matching administrative moderation.
    await tx.$queryRaw`SELECT competition_id FROM competition WHERE competition_id = ${reference.competitionId}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT team_id FROM team WHERE team_id = ${teamId}::uuid FOR UPDATE`;
    const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
    if (team.competitionId !== reference.competitionId) {
      throw new TeamCompetitionChanged();
    }
    const captain = await tx.teamMembership.findFirst({
      where: { teamId: team.id, userId, role: 'CAPTAIN', endedAt: null },
      select: { id: true },
    });
    if (!captain) {
      throw new ApiProblem({
        status: 403,
        code: 'FORBIDDEN',
        title: 'Captain permission required',
        detail: 'Only the current team captain can publish for this team.',
      });
    }
    const competition = await tx.competition.findUniqueOrThrow({
      where: { id: team.competitionId },
    });
    if (!replay && !['VERIFIED', 'PENDING_VERIFICATION'].includes(competition.verificationStatus)) {
      throw new ApiProblem({
        status: 409,
        code: 'COMPETITION_NOT_RECRUITABLE',
        title: 'Competition is not recruitable',
        detail: 'New posts cannot be published for a rejected or merged competition.',
      });
    }
    return team.id;
  }

  private async createTeam(
    tx: Prisma.TransactionClient,
    userId: string,
    input: NonNullable<PublishRecruitmentPostDto['newTeam']>,
  ) {
    let competition: Competition;
    if (input.competitionProposal) {
      competition = await this.proposals.resolveForPublication(tx, input.competitionProposal);
    } else {
      await tx.$queryRaw`SELECT competition_id FROM competition WHERE competition_id = ${input.competitionId!}::uuid FOR SHARE`;
      const selected = await tx.competition.findUnique({ where: { id: input.competitionId! } });
      if (!selected || selected.verificationStatus !== 'VERIFIED') {
        throw new ApiProblem({
          status: 404,
          code: 'NOT_FOUND',
          title: 'Competition not found',
          detail: 'The requested competition is unavailable.',
        });
      }
      competition = selected;
    }
    if (
      (competition.minTeamSize !== null && input.targetTeamSize < competition.minTeamSize) ||
      (competition.maxTeamSize !== null && input.targetTeamSize > competition.maxTeamSize)
    ) {
      throw new ApiProblem({
        status: 422,
        code: 'VALIDATION_FAILED',
        title: 'Validation failed',
        detail: 'Check the supplied fields.',
        errors: [
          {
            field: 'newTeam.targetTeamSize',
            message: 'Team size must satisfy the competition limits.',
          },
        ],
      });
    }
    // Serialize joins for this caller without blocking foreign-key references to their profile.
    await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR NO KEY UPDATE`;
    const membership = await tx.teamMembership.findFirst({
      where: { userId, competitionId: competition.id, endedAt: null },
      select: { id: true },
    });
    if (membership) {
      throw new ApiProblem({
        status: 409,
        code: 'ALREADY_IN_TEAM',
        title: 'Already in a team',
        detail: 'The caller already belongs to a team in this competition.',
      });
    }
    const now = new Date();
    const team = await tx.team.create({
      data: {
        name: input.name,
        targetTeamSize: input.targetTeamSize,
        competitionId: competition.id,
        createdAt: now,
        memberships: { create: { userId, role: 'CAPTAIN', joinedAt: now } },
      },
    });
    const conversation = await tx.conversation.create({ data: { kind: 'TEAM', createdAt: now } });
    await tx.teamConversation.create({
      data: { teamId: team.id, conversationId: conversation.id },
    });

    // Resolve expiry before ALREADY_IN_TEAM so an expired application keeps its proper reason/time.
    const posts = await tx.$queryRaw<{ id: string }[]>`
      SELECT p.post_id AS id FROM recruitment_post p
      JOIN team t ON t.team_id = p.team_id
      WHERE t.competition_id = ${competition.id}::uuid
        AND EXISTS (
          SELECT 1 FROM application a WHERE a.post_id = p.post_id
          AND a.applicant_id = ${userId}::uuid AND a.status = 'PENDING'
        )
      ORDER BY p.post_id FOR UPDATE OF p
    `;
    for (const { id } of posts) {
      const post = await tx.recruitmentPost.findUniqueOrThrow({ where: { id } });
      if (post.status === 'OPEN' && post.closesAt <= new Date()) {
        await expirePost(tx, post.id, post.closesAt, new Date());
      }
    }
    await closePendingApplications(
      tx,
      {
        applicantId: userId,
        post: { team: { competitionId: competition.id } },
      },
      'ALREADY_IN_TEAM',
      new Date(),
      null,
    );
    return team.id;
  }
}
