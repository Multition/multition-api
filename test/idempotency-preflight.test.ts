import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DatabaseService } from '../src/database.service.js';
import { IdempotencyService } from '../src/idempotency/idempotency.service.js';

describe.runIf(Boolean(process.env.DATABASE_URL))(
  'idempotency preflight and replacement status',
  () => {
    let database: DatabaseService;
    let idempotency: IdempotencyService;
    const userId = randomUUID();

    beforeAll(() => {
      database = new DatabaseService();
      idempotency = new IdempotencyService(database);
    });
    afterEach(async () => {
      await database.idempotencyRecord.deleteMany({ where: { userId } });
    });
    afterAll(async () => {
      await database?.$disconnect();
    });

    function operation() {
      const id = randomUUID();
      return {
        userId,
        key: randomUUID(),
        method: 'PUT' as const,
        path: '/v1/me/cv',
        requestHash: 'synthetic-payload-hash',
        resultKind: 'CV_DOCUMENT' as const,
        write: vi.fn(async () => ({ id, body: { id } })),
        replay: vi.fn(async () => ({ id })),
      };
    }

    it('does not reserve a missing result or invoke callbacks during preflight', async () => {
      const request = operation();
      expect(await idempotency.tryReplay(request)).toBeNull();
      expect(request.write).not.toHaveBeenCalled();
      expect(request.replay).not.toHaveBeenCalled();
      expect(await database.idempotencyRecord.count({ where: { userId } })).toBe(0);
      expect((await idempotency.execute(request)).status).toBe(201);
    });

    it('replays with 200 without changing retention or invoking write again', async () => {
      const request = operation();
      const first = await idempotency.execute(request);
      const before = await database.idempotencyRecord.findFirstOrThrow({ where: { userId } });
      expect(await idempotency.tryReplay({ ...request, key: request.key.toUpperCase() })).toEqual({
        ...first,
        status: 200,
      });
      expect(request.write).toHaveBeenCalledTimes(1);
      expect(await database.idempotencyRecord.findFirstOrThrow({ where: { userId } })).toEqual(
        before,
      );
    });

    it('allows an explicitly successful replacement to return 200 instead of 201', async () => {
      const request = operation();
      const result = await idempotency.execute({
        ...request,
        write: async () => ({ ...(await request.write()), status: 200 as const }),
      });
      expect(result.status).toBe(200);
      expect(await idempotency.tryReplay(request)).toEqual(result);
    });

    it('rejects invalid keys and conflicting payloads or result kinds on preflight', async () => {
      const request = operation();
      await expect(idempotency.tryReplay({ ...request, key: 'invalid' })).rejects.toMatchObject({
        problem: { status: 400, code: 'INVALID_REQUEST' },
      });
      await idempotency.execute(request);
      for (const conflict of [{ requestHash: 'different' }, { resultKind: 'MESSAGE' as const }]) {
        await expect(idempotency.tryReplay({ ...request, ...conflict })).rejects.toMatchObject({
          problem: { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' },
        });
      }
    });

    it('ignores expired results, but rechecks the winner at final execution', async () => {
      const request = operation();
      await idempotency.execute(request);
      await database.idempotencyRecord.updateMany({
        where: { userId },
        data: {
          createdAt: new Date(Date.now() - 172_800_000),
          expiresAt: new Date(Date.now() - 86_400_000),
        },
      });
      expect(await idempotency.tryReplay(request)).toBeNull();
      const next = { ...operation(), key: request.key };
      const winner = await idempotency.execute(next);
      expect(await idempotency.execute(next)).toEqual({ ...winner, status: 200 });
      expect(next.write).toHaveBeenCalledTimes(1);
    });

    it('preserves replay authorization errors and releases the lock after failure', async () => {
      const request = operation();
      await idempotency.execute(request);
      await expect(
        idempotency.tryReplay({
          ...request,
          replay: async () => {
            throw new Error('Access ended');
          },
        }),
      ).rejects.toThrow('Access ended');
      expect(await idempotency.tryReplay(request)).toMatchObject({ status: 200 });
    });

    it('returns REQUEST_IN_PROGRESS on preflight while finalization owns the same key', async () => {
      const request = operation();
      let entered!: () => void;
      let release!: () => void;
      const writing = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const first = idempotency.execute({
        ...request,
        write: async () => {
          entered();
          await gate;
          return request.write();
        },
      });
      try {
        await writing;
        await expect(idempotency.tryReplay(request)).rejects.toMatchObject({
          problem: { status: 409, code: 'REQUEST_IN_PROGRESS' },
        });
      } finally {
        release();
        await first;
      }
      expect(await idempotency.tryReplay(request)).toMatchObject({ status: 200 });
    });
  },
);
