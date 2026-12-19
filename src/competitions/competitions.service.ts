import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { components } from '../../openapi/generated/mvp-v1.js';
import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import {
  toCompetition,
  toCompetitionSummary,
  type CompetitionSummaryRecord,
} from './competition.mapper.js';
import type { CompetitionQueryDto } from './dto/competition-query.dto.js';

type Competition = components['schemas']['Competition'];
type CompetitionPage = components['schemas']['CompetitionPage'];

const positionSchema = z.strictObject({
  asOf: z.iso.datetime(),
  deadline: z.iso.datetime().nullable(),
  id: z.uuid(),
});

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
    // Keep the cutoff fixed until the client starts a new list.
    const asOf = page.after ? new Date(page.after.asOf) : new Date();
    const priority = Prisma.sql`CASE
      WHEN registration_deadline_at > ${asOf} THEN 0
      WHEN registration_deadline_at IS NULL THEN 1
      ELSE 2
    END`;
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

    if (page.after) {
      const { deadline, id } = page.after;
      const afterDeadline = deadline === null ? null : new Date(deadline);
      const afterPriority = afterDeadline === null ? 1 : afterDeadline > asOf ? 0 : 2;
      conditions.push(Prisma.sql`(
        ${priority}, COALESCE(registration_deadline_at, '-infinity'::timestamptz), competition_id
      ) > (
        ${afterPriority}::int, COALESCE(${afterDeadline}::timestamptz, '-infinity'::timestamptz), ${id}::uuid
      )`);
    }

    const records = await this.database.$queryRaw<CompetitionSummaryRecord[]>(Prisma.sql`
      SELECT competition_id AS id, title, category,
             cover_image_url AS "coverImageUrl",
             verification_status AS "verificationStatus",
             review_reason AS "reviewReason",
             organizer_name AS "organizerName",
             location_label AS "locationLabel", mode,
             registration_deadline_at AS "registrationDeadlineAt", featured
        FROM competition
       WHERE ${Prisma.join(conditions, ' AND ')}
       ORDER BY ${priority}, registration_deadline_at ASC NULLS LAST, competition_id ASC
       LIMIT ${page.take}
    `);
    const result = page.finish(records, (record) => ({
      asOf: asOf.toISOString(),
      deadline: record.registrationDeadlineAt?.toISOString() ?? null,
      id: record.id,
    }));
    return { ...result, items: result.items.map(toCompetitionSummary) };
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
    return toCompetition(record);
  }
}
