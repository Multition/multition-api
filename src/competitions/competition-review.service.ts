import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma, type Competition } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import { toCompetition } from './competition.mapper.js';
import type { CompetitionReviewQueryDto } from './dto/competition-review-query.dto.js';

type CompetitionReview = components['schemas']['CompetitionReview'];
type CompetitionReviewPage = components['schemas']['CompetitionReviewPage'];
type LatestPost = {
  competitionId: string;
  id: string;
  role: string;
  teamId: string;
  teamName: string;
};

const positionSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

function toReview(record: Competition, latestPost?: LatestPost): CompetitionReview {
  return {
    ...toCompetition(record),
    mergedIntoCompetitionId: record.mergedIntoCompetitionId,
    latestRecruitmentPost: latestPost
      ? {
          id: latestPost.id,
          role: latestPost.role,
          team: { id: latestPost.teamId, name: latestPost.teamName },
          competition: {
            id: record.id,
            title: record.title,
            category: record.category,
            coverImageUrl: record.coverImageUrl,
            verificationStatus: record.verificationStatus,
            reviewReason: record.reviewReason,
          },
        }
      : null,
  };
}

@Injectable()
export class CompetitionReviewService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async listPendingCompetitions(
    userId: string,
    query: CompetitionReviewQueryDto,
  ): Promise<CompetitionReviewPage> {
    const page = createCursorPage(query, { list: 'pending-competitions', userId }, positionSchema);
    const where: Prisma.CompetitionWhereInput = { verificationStatus: 'PENDING_VERIFICATION' };
    if (page.after) {
      const { createdAt, id } = page.after;
      where.OR = [
        { createdAt: { gt: new Date(createdAt) } },
        { createdAt: new Date(createdAt), id: { gt: id } },
      ];
    }
    const records = await this.database.competition.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: page.take,
    });
    const result = page.finish(records, (record) => ({
      createdAt: record.createdAt.toISOString(),
      id: record.id,
    }));
    const latestPosts = await this.getLatestPosts(result.items.map(({ id }) => id));
    return {
      ...result,
      items: result.items.map((record) => toReview(record, latestPosts.get(record.id))),
    };
  }

  async getCompetitionReview(
    id: string,
    database: Prisma.TransactionClient = this.database,
  ): Promise<CompetitionReview> {
    const record = await database.competition.findUnique({ where: { id } });
    if (!record) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Competition not found',
        detail: 'The requested competition is unavailable.',
      });
    }
    const latestPosts = await this.getLatestPosts([record.id], database);
    return toReview(record, latestPosts.get(record.id));
  }

  private async getLatestPosts(
    competitionIds: string[],
    database: Prisma.TransactionClient = this.database,
  ): Promise<Map<string, LatestPost>> {
    if (competitionIds.length === 0) {
      return new Map();
    }
    // Select one post across all teams per competition, including closed posts.
    // ID breaks ties when two posts share the same publication timestamp.
    const posts = await database.$queryRaw<LatestPost[]>(Prisma.sql`
      SELECT DISTINCT ON (t.competition_id)
             t.competition_id AS "competitionId", p.post_id AS id, p.role,
             t.team_id AS "teamId", t.name AS "teamName"
        FROM recruitment_post p
        JOIN team t ON t.team_id = p.team_id
       WHERE t.competition_id IN (${Prisma.join(competitionIds.map((id) => Prisma.sql`${id}::uuid`))})
       ORDER BY t.competition_id, p.created_at DESC, p.post_id DESC
    `);
    return new Map(posts.map((post) => [post.competitionId, post]));
  }
}
