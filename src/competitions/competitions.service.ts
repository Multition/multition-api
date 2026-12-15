import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma, type Competition as CompetitionRecord } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import type { CompetitionQueryDto } from './dto/competition-query.dto.js';

type Competition = components['schemas']['Competition'];
type CompetitionSummary = components['schemas']['CompetitionSummary'];
type CompetitionPage = components['schemas']['CompetitionPage'];
type SummaryRecord = Pick<
  CompetitionRecord,
  | 'id'
  | 'title'
  | 'category'
  | 'coverImageUrl'
  | 'verificationStatus'
  | 'reviewReason'
  | 'organizerName'
  | 'locationLabel'
  | 'mode'
  | 'registrationDeadlineAt'
  | 'featured'
>;

const positionSchema = z.strictObject({
  deadline: z.iso.datetime().nullable(),
  id: z.uuid(),
});

function toSummary(record: SummaryRecord): CompetitionSummary {
  return {
    id: record.id,
    title: record.title,
    category: record.category,
    coverImageUrl: record.coverImageUrl,
    verificationStatus: record.verificationStatus,
    reviewReason: record.reviewReason,
    organizerName: record.organizerName,
    locationLabel: record.locationLabel,
    mode: record.mode,
    registrationDeadlineAt: record.registrationDeadlineAt?.toISOString() ?? null,
    featured: record.featured,
  };
}

@Injectable()
export class CompetitionsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async listCompetitions(userId: string, query: CompetitionQueryDto): Promise<CompetitionPage> {
    const keyword = query.q ?? '';
    const featured = query.featured;
    const page = createCursorPage(
      query,
      {
        list: 'competitions',
        userId,
        filters: { q: keyword, category: query.category ?? null, featured },
      },
      positionSchema,
    );
    const conditions = [Prisma.sql`verification_status = 'VERIFIED'`];

    if (query.category !== undefined) {
      conditions.push(Prisma.sql`category = ${query.category}::category`);
    }
    if (featured) {
      conditions.push(Prisma.sql`featured = true`);
    }
    if (keyword !== '') {
      // Search treats SQL wildcards as literal input, not as a user-written pattern.
      const escapedKeyword = keyword.replace(/[\\%_]/g, '\\$&');
      const pattern = Prisma.sql`'%' || multition_search_fold(${escapedKeyword}) || '%'`;
      conditions.push(Prisma.sql`(
        multition_search_fold(title) LIKE ${pattern}
        OR multition_search_fold(organizer_name) LIKE ${pattern}
      )`);
    }

    if (page.after !== undefined) {
      const { deadline, id } = page.after;
      if (deadline === null) {
        conditions.push(Prisma.sql`(
          registration_deadline_at IS NULL AND competition_id > ${id}::uuid
        )`);
      } else {
        const afterDeadline = new Date(deadline);
        // Unknown deadlines follow all dated rows and are ordered by ID themselves.
        conditions.push(Prisma.sql`(
          registration_deadline_at > ${afterDeadline}
          OR (registration_deadline_at = ${afterDeadline} AND competition_id > ${id}::uuid)
          OR registration_deadline_at IS NULL
        )`);
      }
    }

    const records = await this.database.$queryRaw<SummaryRecord[]>(Prisma.sql`
      SELECT competition_id AS id, title, category,
             cover_image_url AS "coverImageUrl",
             verification_status AS "verificationStatus",
             review_reason AS "reviewReason",
             organizer_name AS "organizerName",
             location_label AS "locationLabel", mode,
             registration_deadline_at AS "registrationDeadlineAt", featured
        FROM competition
       WHERE ${Prisma.join(conditions, ' AND ')}
       ORDER BY registration_deadline_at ASC NULLS LAST, competition_id ASC
       LIMIT ${page.take}
    `);
    const result = page.finish(records, (record) => ({
      deadline: record.registrationDeadlineAt?.toISOString() ?? null,
      id: record.id,
    }));
    return { ...result, items: result.items.map(toSummary) };
  }

  async getCompetition(id: string): Promise<Competition> {
    const record = await this.database.competition.findFirst({
      where: { id, verificationStatus: 'VERIFIED' },
    });
    if (!record) {
      throw new ApiProblem({
        status: 404,
        code: 'NOT_FOUND',
        title: 'Competition not found',
        detail: 'The requested competition is unavailable.',
      });
    }
    return {
      ...toSummary(record),
      description: record.description,
      officialUrl: record.officialUrl,
      minTeamSize: record.minTeamSize,
      maxTeamSize: record.maxTeamSize,
    };
  }
}
