import { Injectable } from '@nestjs/common';

import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { normalizeOfficialUrl } from '../lib/competition-url.js';

@Injectable()
export class CompetitionProposalsService {
  async resolveForPublication(
    tx: Prisma.TransactionClient,
    proposal: components['schemas']['CompetitionProposalInput'],
  ) {
    let normalizedOfficialUrl: string;
    try {
      normalizedOfficialUrl = normalizeOfficialUrl(proposal.officialUrl);
      if (normalizedOfficialUrl.length > 2048) {
        throw new Error('Normalized URL exceeds the database field length.');
      }
    } catch {
      throw new ApiProblem({
        status: 422,
        code: 'VALIDATION_FAILED',
        title: 'Validation failed',
        detail: 'Check the supplied fields.',
        errors: [
          {
            field: 'newTeam.competitionProposal.officialUrl',
            message:
              'Supply an HTTPS URL without credentials, at most 2048 characters after normalization.',
          },
        ],
      });
    }
    // Serialize the "not found -> create" path, including proposals sent with different retry keys.
    const sourceLockKey = `competition-source-url:${normalizedOfficialUrl}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sourceLockKey}, 0))`;
    const records = await tx.$queryRaw<{ id: string }[]>`
      SELECT competition_id AS id FROM competition
       WHERE normalized_official_url = ${normalizedOfficialUrl}
         AND verification_status IN ('VERIFIED', 'PENDING_VERIFICATION')
       FOR SHARE
    `;
    if (records[0]) {
      const competition = await tx.competition.findUniqueOrThrow({ where: { id: records[0].id } });
      if (competition.verificationStatus === 'VERIFIED') {
        throw new ApiProblem({
          status: 409,
          code: 'COMPETITION_ALREADY_EXISTS',
          title: 'Competition already exists',
          detail: 'Select the verified competition before publishing.',
          resource: { kind: 'COMPETITION', id: competition.id },
        });
      }
      // Reuse the original proposal without overwriting the submitter's information.
      return competition;
    }
    return tx.competition.create({
      data: { ...proposal, normalizedOfficialUrl },
    });
  }
}
