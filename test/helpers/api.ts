/**
 * Dựng API thật (createApp) với JWKS giả để ký token cho từng hồ sơ test.
 * Theo mẫu test/auth.test.ts: stub SUPABASE_URL và fetch JWKS trước khi import app,
 * vì src/config/env.ts đọc biến môi trường lúc import.
 */
import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { vi } from 'vitest';

import { seedDemoData } from '../../prisma/demo-seed.js';
import type { DatabaseService } from '../../src/database.service.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const projectUrl = 'https://multition-api-test.supabase.co';
const issuer = `${projectUrl}/auth/v1`;
const keyId = 'local-api-test';

export type TestApi = Awaited<ReturnType<typeof startApi>>;

export async function startApi({ seedDemo = false } = {}) {
  vi.stubEnv('SUPABASE_URL', projectUrl);
  vi.stubEnv('ADMIN_USER_IDS', '');
  vi.stubEnv('LOG_LEVEL', 'silent');
  const keys = await generateKeyPair('ES256');
  const publicKey = await exportJWK(keys.publicKey);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ keys: [{ ...publicKey, kid: keyId, alg: 'ES256' }] })));

  const { createApp } = await import('../../src/app.js');
  const { DatabaseService: DatabaseProvider } = await import('../../src/database.service.js');
  const app: INestApplication = await createApp();
  const database = app.get<DatabaseService>(DatabaseProvider);
  try {
    if (seedDemo) {
      const seedClient = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
      try {
        await seedDemoData(seedClient);
      } finally {
        await seedClient.$disconnect();
      }
    }
    await app.listen(0, '127.0.0.1');
  } catch (error) {
    await close();
    throw error;
  }

  async function tokenFor(userId: string) {
    return new SignJWT({
      iss: issuer, aud: 'authenticated', sub: userId, role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 300,
    }).setProtectedHeader({ alg: 'ES256', kid: keyId }).sign(keys.privateKey);
  }

  function as(userId: string) {
    const server = app.getHttpServer();
    const auth = async () => `Bearer ${await tokenFor(userId)}`;
    return {
      async get(path: string) {
        return request(server).get(path).set('Authorization', await auth());
      },
      async post(path: string, body?: object, key?: string) {
        const call = request(server).post(path).set('Authorization', await auth());
        if (key) call.set('Idempotency-Key', key);
        return body === undefined ? call : call.send(body);
      },
      async patch(path: string, body?: object) {
        const call = request(server).patch(path).set('Authorization', await auth());
        return body === undefined ? call : call.send(body);
      },
      async delete(path: string) {
        return request(server).delete(path).set('Authorization', await auth());
      },
    };
  }

  async function close() {
    try {
      await app.close();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }

  return { app, database, as, close };
}

/** Tạo `count` hồ sơ tạm với UUID ngẫu nhiên. */
export async function createProfiles(database: DatabaseService, count: number, prefix = 'Test') {
  const ids = Array.from({ length: count }, () => randomUUID());
  await database.userProfile.createMany({
    data: ids.map((userId, index) => ({ userId, displayName: `${prefix} ${index + 1}` })),
  });
  return ids;
}

/** Xóa mọi dữ liệu chat, thông báo, idempotency gắn với các hồ sơ tạm rồi xóa hồ sơ. */
export async function cleanupProfiles(database: DatabaseService, userIds: string[]) {
  if (userIds.length === 0) return;
  const requests = await database.chatRequest.findMany({
    where: { OR: [{ senderId: { in: userIds } }, { recipientId: { in: userIds } }] },
    select: { id: true, directConversation: { select: { conversationId: true } } },
  });
  const conversationIds = requests.flatMap((r) => (r.directConversation ? [r.directConversation.conversationId] : []));
  await database.$transaction([
    database.notification.deleteMany({
      where: { OR: [{ recipientId: { in: userIds } }, { actorId: { in: userIds } }] },
    }),
    database.message.deleteMany({
      where: { OR: [{ senderId: { in: userIds } }, { conversationId: { in: conversationIds } }] },
    }),
    database.conversation.deleteMany({ where: { id: { in: conversationIds } } }),
    database.chatRequest.deleteMany({ where: { id: { in: requests.map((r) => r.id) } } }),
    database.idempotencyRecord.deleteMany({ where: { userId: { in: userIds } } }),
    database.userProfile.deleteMany({ where: { userId: { in: userIds } } }),
  ]);
}
