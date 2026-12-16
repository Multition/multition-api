import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Competition } from '../generated/prisma/client.js';

export type CompetitionSummaryRecord = Pick<
  Competition,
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

export function toCompetitionSummary(
  record: CompetitionSummaryRecord,
): components['schemas']['CompetitionSummary'] {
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

export function toCompetition(record: Competition): components['schemas']['Competition'] {
  return {
    ...toCompetitionSummary(record),
    description: record.description,
    officialUrl: record.officialUrl,
    minTeamSize: record.minTeamSize,
    maxTeamSize: record.maxTeamSize,
  };
}
