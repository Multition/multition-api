import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DatabaseService } from '../src/database.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { ApiProblem } from '../src/http/api-problem.js';
import { IdempotencyService, hashFilePayload, hashJsonPayload } from '../src/idempotency/idempotency.service.js';

describe('request fingerprints', () => {
  it('ignores JSON object key order and preserves array order', () => {
    expect(hashJsonPayload({ a: 1, b: { x: false, y: [1, 2] } }))
      .toBe(hashJsonPayload({ b: { y: [1, 2], x: false }, a: 1 }));
    expect(hashJsonPayload({ list: [1, 2] })).not.toBe(hashJsonPayload({ list: [2, 1] }));
  });

  it('uses both the uploaded file name and content', () => {
    const bytes = Buffer.from('example file');
    const fingerprint = hashFilePayload('cv.pdf', bytes);
    expect(fingerprint).toBe(hashFilePayload('cv.pdf', Buffer.from(bytes)));
    expect(fingerprint).not.toBe(hashFilePayload('new-cv.pdf', bytes));
    expect(fingerprint).not.toBe(hashFilePayload('cv.pdf', Buffer.from('different content')));
  });
});

describe.runIf(Boolean(process.env.DATABASE_URL))('idempotent writes in PostgreSQL', () => {
  let database: DatabaseService;
  let idempotency: IdempotencyService;
  const userId = randomUUID();
  const recipientId = randomUUID();
  const chatRequestId = randomUUID();
  const conversationId = randomUUID();
  const path = `/v1/conversations/${conversationId}/messages`;
  const keys: string[] = [];
  const messages: string[] = [];

  beforeAll(async () => {
    database = new DatabaseService();
    idempotency = new IdempotencyService(database);
    await database.$transaction(async (tx) => {
      await tx.userProfile.createMany({ data: [
        { userId, displayName: 'Test sender' },
        { userId: recipientId, displayName: 'Test recipient' },
      ] });
      const time = new Date();
      await tx.chatRequest.create({ data: {
        id: chatRequestId, senderId: userId, recipientId, openingText: 'Xin chào',
        decision: 'ACCEPT', createdAt: time, decidedAt: time,
      } });
      await tx.conversation.create({ data: { id: conversationId, kind: 'DIRECT' } });
      await tx.directConversation.create({ data: { conversationId, requestId: chatRequestId } });
    });
  });

  afterEach(async () => {
    await database.idempotencyRecord.deleteMany({ where: { userId, key: { in: keys.splice(0) } } });
    await database.message.deleteMany({ where: { id: { in: messages.splice(0) } } });
  });

  afterAll(async () => {
    if (!database) return;
    try {
      await database.conversation.deleteMany({ where: { id: conversationId } });
      await database.chatRequest.deleteMany({ where: { id: chatRequestId } });
      await database.userProfile.deleteMany({ where: { userId: { in: [userId, recipientId] } } });
    } finally {
      await database.$disconnect();
    }
  });

  function sendingMessage() {
    const key = randomUUID();
    const id = randomUUID();
    const text = 'Tin nhắn dùng để kiểm thử gửi lại';
    keys.push(key);
    messages.push(id);

    return {
      userId, key, path, id,
      method: 'POST' as const,
      requestHash: hashJsonPayload({ text }),
      resultKind: 'MESSAGE' as const,
      write: vi.fn(async (tx: Prisma.TransactionClient) => {
        const body = await tx.message.create({
          data: { id, conversationId, senderId: userId, text },
        });
        await tx.notification.create({
          data: { recipientId, actorId: userId, messageId: body.id, type: 'MESSAGE_RECEIVED' },
        });
        return { id: body.id, body };
      }),
      replay: vi.fn((tx: Prisma.TransactionClient, resultId: string) =>
        tx.message.findUniqueOrThrow({ where: { id: resultId, senderId: userId, conversationId } })),
    };
  }

  it('returns 201 then 200 for the same key and keeps one message and notification', async () => {
    const operation = sendingMessage();
    const first = await idempotency.execute(operation);
    const replay = await idempotency.execute({ ...operation, key: operation.key.toUpperCase() });
    expect(first.status).toBe(201);
    expect(replay).toEqual({ status: 200, body: first.body });
    expect(operation.write).toHaveBeenCalledTimes(1);
    expect(operation.replay).toHaveBeenCalledTimes(1);
    expect(await database.message.count({ where: { id: operation.id } })).toBe(1);
    expect(await database.notification.count({ where: { messageId: operation.id, recipientId } })).toBe(1);

    const record = await database.idempotencyRecord.findFirstOrThrow({ where: { userId, key: operation.key } });
    expect(record.expiresAt.getTime() - record.createdAt.getTime()).toBe(86_400_000);
    await expect(idempotency.execute({ ...operation, requestHash: hashJsonPayload({ text: 'Different text' }) }))
      .rejects.toMatchObject({ problem: { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' } });
  });

  it('lets the replay callback reject access without running the original write again', async () => {
    const operation = sendingMessage();
    await idempotency.execute(operation);
    await expect(idempotency.execute({ ...operation, replay: async () => {
      throw new ApiProblem({ status: 404, code: 'NOT_FOUND', title: 'Not found', detail: 'Access has ended.' });
    } })).rejects.toMatchObject({ problem: { status: 404, code: 'NOT_FOUND' } });
    expect(operation.write).toHaveBeenCalledTimes(1);
  });

  it('returns 409 while an identical write is in progress, then replays the committed result', async () => {
    const operation = sendingMessage();
    let markEntered!: () => void;
    let allowWrite!: () => void;
    const entered = new Promise<void>((resolve) => { markEntered = resolve; });
    const release = new Promise<void>((resolve) => { allowWrite = resolve; });
    const first = idempotency.execute({
      ...operation,
      write: async (tx) => {
        markEntered();
        await release;
        return operation.write(tx);
      },
    });
    try {
      await Promise.race([entered, first]);
      await expect(idempotency.execute(operation))
        .rejects.toMatchObject({ problem: { status: 409, code: 'REQUEST_IN_PROGRESS' } });
    } finally {
      allowWrite();
      await first;
    }
    expect(await idempotency.execute(operation)).toMatchObject({ status: 200, body: { id: operation.id } });
    expect(operation.write).toHaveBeenCalledTimes(1);
  });

  it('rolls back the message and notification when a write fails and allows retry', async () => {
    const operation = sendingMessage();
    await expect(idempotency.execute({
      ...operation,
      write: async (tx) => {
        await operation.write(tx);
        throw new Error('write failed');
      },
    })).rejects.toThrow('write failed');
    expect(await database.message.findUnique({ where: { id: operation.id } })).toBeNull();
    expect(await database.notification.count({ where: { messageId: operation.id } })).toBe(0);
    expect(await database.idempotencyRecord.findFirst({ where: { userId, key: operation.key } })).toBeNull();
    expect(await idempotency.execute(operation)).toMatchObject({ status: 201, body: { id: operation.id } });
  });
});
