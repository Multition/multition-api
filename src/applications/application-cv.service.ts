import { Inject, Injectable } from '@nestjs/common';

import { DatabaseService } from '../database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { cvDownloadLifetimeSeconds, cvNotCurrent, cvUnavailable } from '../profiles/cv-document.js';
import { expirePost } from '../recruitment/recruitment-post-lifecycle.js';
import { R2StorageService } from '../storage/r2-storage.service.js';
import { applicationInclude, toApplication } from './application.mapper.js';

function notPending() {
  return new ApiProblem({
    status: 409,
    code: 'APPLICATION_NOT_PENDING',
    title: 'Application already resolved',
    detail: 'CV consent can only be changed while the application is pending.',
  });
}

@Injectable()
export class ApplicationCvService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(R2StorageService) private readonly storage: R2StorageService,
  ) {}

  async setSharing(userId: string, applicationId: string, cvId: string | null) {
    userId = userId.toLowerCase();
    const selectedCvId = cvId?.toLowerCase() ?? null;
    const result = await this.database.$transaction(
      async (tx) => {
        const record = await this.loadContext(tx, userId, applicationId, 'write');
        if (record.applicantId !== userId) {
          throw new ApiProblem({
            status: 403,
            code: 'FORBIDDEN',
            title: 'Applicant permission required',
            detail: 'Only the applicant can change CV consent.',
          });
        }
        if (record.status !== 'PENDING') {
          throw notPending();
        }
        if (record.post.status === 'OPEN' && record.post.closesAt <= new Date()) {
          await expirePost(tx, record.postId, record.post.closesAt, new Date());
          return { problem: notPending() };
        }
        if (record.post.status !== 'OPEN') {
          throw new ApiProblem({
            status: 409,
            code: 'POST_NOT_OPEN',
            title: 'Recruitment post is not open',
            detail: 'CV consent can only be changed on a pending application to an open post.',
          });
        }
        if (selectedCvId) {
          await tx.$queryRaw`
            SELECT cv_id FROM cv_document
            WHERE cv_id = ${selectedCvId}::uuid AND user_id = ${userId}::uuid FOR SHARE
          `;
          const cv = await tx.cvDocument.findFirst({
            where: { id: selectedCvId, userId, retiredAt: null },
          });
          if (!cv) {
            throw cvNotCurrent();
          }
        }
        const now = new Date();
        if (record.post.closesAt <= now) {
          await expirePost(tx, record.postId, record.post.closesAt, now);
          return { problem: notPending() };
        }
        const updated = await tx.application.update({
          where: { id: applicationId },
          data: { cvId: selectedCvId },
          include: applicationInclude,
        });
        return { body: toApplication(updated, userId, now) };
      },
      { isolationLevel: 'ReadCommitted' },
    );
    if ('problem' in result) {
      throw result.problem;
    }
    return result.body;
  }

  createDownloadLink(userId: string, applicationId: string) {
    userId = userId.toLowerCase();
    return this.database.$transaction(
      async (tx) => {
        const record = await this.loadContext(tx, userId, applicationId, 'read');
        if (!record.cvId) {
          throw cvUnavailable();
        }
        await tx.$queryRaw`
          SELECT cv_id FROM cv_document
          WHERE cv_id = ${record.cvId}::uuid AND user_id = ${record.applicantId}::uuid FOR SHARE
        `;
        await tx.$queryRaw`SELECT application_id FROM application WHERE application_id = ${applicationId}::uuid FOR SHARE`;
        const cv = await tx.cvDocument.findFirst({
          where: { id: record.cvId, userId: record.applicantId, retiredAt: null },
        });
        // Evaluate effective expiry only after all lock waits, just before local signing.
        if (!cv || !toApplication(record, userId, new Date()).canDownloadCv) {
          throw cvUnavailable();
        }
        return this.storage.createDownloadLink(cv.objectKey, cvDownloadLifetimeSeconds);
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async loadContext(
    tx: Prisma.TransactionClient,
    userId: string,
    applicationId: string,
    access: 'read' | 'write',
  ) {
    const reference = await tx.application.findFirst({
      where: {
        id: applicationId,
        OR: [
          { applicantId: userId },
          { post: { team: { memberships: { some: { userId, role: 'CAPTAIN', endedAt: null } } } } },
        ],
      },
      select: { applicantId: true, postId: true, post: { select: { teamId: true } } },
    });
    if (!reference) {
      throw cvUnavailable();
    }
    if (access === 'write') {
      await tx.$queryRaw`SELECT team_id FROM team WHERE team_id = ${reference.post.teamId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${reference.applicantId}::uuid FOR NO KEY UPDATE`;
      await tx.$queryRaw`SELECT post_id FROM recruitment_post WHERE post_id = ${reference.postId}::uuid FOR UPDATE`;
    } else {
      await tx.$queryRaw`SELECT team_id FROM team WHERE team_id = ${reference.post.teamId}::uuid FOR SHARE`;
      await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${reference.applicantId}::uuid FOR SHARE`;
      await tx.$queryRaw`SELECT post_id FROM recruitment_post WHERE post_id = ${reference.postId}::uuid FOR SHARE`;
    }
    // Never acquire a competition/team lock after the applicant profile lock.
    const record = await tx.application.findUniqueOrThrow({
      where: { id: applicationId },
      include: applicationInclude,
    });
    const isCaptain = record.post.team.memberships.some((member) => member.userId === userId);
    if (record.applicantId !== userId && !isCaptain) {
      throw cvUnavailable();
    }
    return record;
  }
}
