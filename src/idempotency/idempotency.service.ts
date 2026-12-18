import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IdempotencyResultKind } from '../generated/prisma/enums.js';
import { ApiProblem } from '../http/api-problem.js';
import { canonicalJson, type JsonValue } from '../lib/canonical-json.js';

const retentionMs = 24 * 60 * 60 * 1000;
const keySchema = z.uuid();

type IdempotentRequest = {
  userId: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  key: unknown;
  requestHash: string;
  resultKind: IdempotencyResultKind;
};

type IdempotentReplay<T> = IdempotentRequest & {
  replay: (tx: Prisma.TransactionClient, resultId: string) => Promise<T>;
};

type IdempotentWrite<T> = IdempotentReplay<T> & {
  write: (tx: Prisma.TransactionClient) => Promise<{ id: string; body: T; status?: 200 | 201 }>;
};

function requestScope(operation: IdempotentRequest) {
  const key = keySchema.safeParse(operation.key);
  if (!key.success) {
    throw new ApiProblem({
      status: 400,
      code: 'INVALID_REQUEST',
      title: 'Invalid idempotency key',
      detail: 'Supply an Idempotency-Key UUID for this operation.',
    });
  }
  return {
    userId: operation.userId.toLowerCase(),
    method: operation.method,
    requestPath: operation.path,
    key: key.data.toLowerCase(),
  };
}

export function hashJsonPayload(payload: JsonValue) {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export function hashFilePayload(fileName: string, bytes: Uint8Array) {
  return createHash('sha256').update(JSON.stringify(fileName)).update('\0').update(bytes).digest('hex');
}

@Injectable()
export class IdempotencyService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async execute<T>(operation: IdempotentWrite<T>): Promise<{ status: 200 | 201; body: T }> {
    const scope = requestScope(operation);
    const where = { userId_method_requestPath_key: scope };

    return this.database.$transaction(
      async (tx) => {
        const previous = await this.findPrevious(tx, scope, operation);
        if (previous) {
          return { status: 200, body: await operation.replay(tx, previous.resultId) };
        }

        const result = await operation.write(tx);
        const createdAt = new Date();
        const data = {
          requestHash: operation.requestHash,
          resultKind: operation.resultKind,
          resultId: result.id,
          createdAt,
          expiresAt: new Date(createdAt.getTime() + retentionMs),
        };
        await tx.idempotencyRecord.upsert({ where, create: { ...scope, ...data }, update: data });
        return { status: result.status ?? 201, body: result.body };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  /** An optimization before external I/O, not a reservation: execute must check again. */
  async tryReplay<T>(operation: IdempotentReplay<T>): Promise<{ status: 200; body: T } | null> {
    const scope = requestScope(operation);
    return this.database.$transaction(
      async (tx) => {
        const previous = await this.findPrevious(tx, scope, operation);
        return previous
          ? { status: 200, body: await operation.replay(tx, previous.resultId) }
          : null;
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async findPrevious(
    tx: Prisma.TransactionClient,
    scope: ReturnType<typeof requestScope>,
    operation: IdempotentRequest,
  ) {
    const lockKey = JSON.stringify(Object.values(scope));
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${lockKey}, 0)) AS acquired
    `;
    if (!lock?.acquired) {
      throw new ApiProblem({
        status: 409,
        code: 'REQUEST_IN_PROGRESS',
        title: 'Request already in progress',
        detail: 'Try again with the same key and payload.',
      });
    }
    const previous = await tx.idempotencyRecord.findUnique({
      where: { userId_method_requestPath_key: scope },
    });
    if (!previous || previous.expiresAt <= new Date()) {
      return null;
    }
    if (
      previous.requestHash !== operation.requestHash ||
      previous.resultKind !== operation.resultKind
    ) {
      throw new ApiProblem({
        status: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
        title: 'Idempotency key already used',
        detail: 'Use a new key for a different operation or payload.',
      });
    }
    return previous;
  }
}
