import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DatabaseService } from '../database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { hashFilePayload, IdempotencyService } from '../idempotency/idempotency.service.js';
import { logger } from '../lib/logger.js';
import { R2StorageService } from '../storage/r2-storage.service.js';
import {
  cvDownloadLifetimeSeconds,
  cvNotCurrent,
  cvObjectPrefix,
  cvUnavailable,
  toCvMetadata,
} from './cv-document.js';

@Injectable()
export class CvService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(R2StorageService) private readonly storage: R2StorageService,
  ) {}

  async upload(userId: string, key: unknown, file: { fileName: string; bytes: Buffer }) {
    userId = userId.toLowerCase();
    const operation = {
      userId,
      key,
      method: 'PUT' as const,
      path: '/v1/me/cv',
      requestHash: hashFilePayload(file.fileName, file.bytes),
      resultKind: 'CV_DOCUMENT' as const,
      replay: (tx: Prisma.TransactionClient, id: string) => this.replay(tx, userId, id),
    };
    const previous = await this.idempotency.tryReplay(operation);
    if (previous) {
      return previous;
    }
    const id = randomUUID();
    const objectKey = `${cvObjectPrefix}${userId}/${id}.pdf`;
    let retired: { id: string; objectKey: string } | undefined;
    try {
      // A timeout does not prove that PutObject failed; compensation also covers this call.
      await this.storage.upload(objectKey, file.bytes, 'application/pdf');
      const result = await this.idempotency.execute({
        ...operation,
        write: async (tx) => {
          await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR NO KEY UPDATE`;
          await tx.$queryRaw`
            SELECT cv_id FROM cv_document WHERE user_id = ${userId}::uuid AND retired_at IS NULL FOR UPDATE
          `;
          const current = await tx.cvDocument.findFirst({ where: { userId, retiredAt: null } });
          const uploadedAt = new Date(Math.max(Date.now(), current?.uploadedAt.getTime() ?? 0));
          if (current) {
            await tx.cvDocument.update({
              where: { id: current.id },
              data: { retiredAt: uploadedAt },
            });
            retired = current;
          }
          const created = await tx.cvDocument.create({
            data: {
              id,
              userId,
              objectKey,
              fileName: file.fileName,
              sizeBytes: file.bytes.length,
              uploadedAt,
            },
          });
          return {
            id,
            body: toCvMetadata(created),
            status: current ? (200 as const) : (201 as const),
          };
        },
      });
      // Another request with the same key may have committed while this one uploaded.
      if (result.body.id !== id) {
        await this.cleanupCandidate(userId, id, objectKey);
      }
      if (retired) {
        await this.deleteRetiredObject(retired.id, retired.objectKey);
      }
      return result;
    } catch (error) {
      await this.cleanupCandidate(userId, id, objectKey);
      throw error;
    }
  }

  private async replay(tx: Prisma.TransactionClient, userId: string, id: string) {
    await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT cv_id FROM cv_document WHERE cv_id = ${id}::uuid AND user_id = ${userId}::uuid FOR SHARE`;
    const cv = await tx.cvDocument.findFirst({ where: { id, userId, retiredAt: null } });
    if (!cv) {
      throw cvNotCurrent();
    }
    return toCvMetadata(cv);
  }

  async remove(userId: string, id: string): Promise<void> {
    userId = userId.toLowerCase();
    const retired = await this.database.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR NO KEY UPDATE`;
        await tx.$queryRaw`SELECT cv_id FROM cv_document WHERE cv_id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        const cv = await tx.cvDocument.findFirst({ where: { id, userId } });
        if (!cv) {
          return null;
        }
        if (cv.retiredAt === null) {
          await tx.cvDocument.update({
            where: { id },
            data: { retiredAt: new Date(Math.max(Date.now(), cv.uploadedAt.getTime())) },
          });
        }
        return { id: cv.id, objectKey: cv.objectKey };
      },
      { isolationLevel: 'ReadCommitted' },
    );
    if (retired) {
      await this.deleteRetiredObject(retired.id, retired.objectKey);
    }
  }

  createDownloadLink(userId: string) {
    userId = userId.toLowerCase();
    return this.database.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR SHARE`;
        await tx.$queryRaw`
          SELECT cv_id FROM cv_document
          WHERE user_id = ${userId}::uuid AND retired_at IS NULL FOR SHARE
        `;
        const cv = await tx.cvDocument.findFirst({ where: { userId, retiredAt: null } });
        if (!cv) {
          throw cvUnavailable();
        }
        // Static credentials make signing local: no R2 HTTP call while holding these locks.
        return this.storage.createDownloadLink(cv.objectKey, cvDownloadLifetimeSeconds);
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async cleanupCandidate(userId: string, id: string, objectKey: string) {
    try {
      const referenced = await this.database.$transaction(
        async (tx) => {
          // A commit with an unknown outcome must release this lock before we inspect its result.
          await tx.$queryRaw`SELECT user_id FROM user_profile WHERE user_id = ${userId}::uuid FOR NO KEY UPDATE`;
          return tx.cvDocument.findUnique({ where: { id }, select: { id: true } });
        },
        { isolationLevel: 'ReadCommitted' },
      );
      if (!referenced) {
        await this.storage.deleteObject(objectKey);
      }
    } catch {
      logger.warn({ cvId: id }, 'CV candidate cleanup deferred; reconcile private storage');
    }
  }

  private async deleteRetiredObject(cvId: string, objectKey: string) {
    try {
      await this.storage.deleteObject(objectKey);
    } catch {
      logger.warn(
        { cvId },
        'Retired CV object cleanup deferred; retry deletion or reconcile private storage',
      );
    }
  }
}
