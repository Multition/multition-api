import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';

type Item = { id: string; type: string; actor: { id: string } | null; target: { kind: string; id: string }; readAt: string | null };

describe.runIf(Boolean(process.env.DATABASE_URL))('notifications API', () => {
  let api: TestApi;
  let profiles: string[] = [];
  const N = ID.notifications;

  beforeAll(async () => {
    api = await startApi({ seedDemo: true });
  }, 30_000);

  afterAll(async () => {
    if (!api) return;
    try {
      await cleanupProfiles(api.database, profiles);
    } finally {
      await api.close();
    }
  });

  const list = (userId: string, query = '') => api.as(userId).get(`/v1/notifications${query}`);
  const byId = (items: Item[], id: string) => items.find((item) => item.id === id);

  /** Đi hết các trang `limit=1` của một truy vấn, trả danh sách ID theo thứ tự. */
  async function walk(userId: string, query: string) {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const suffix: string = cursor ? `&cursor=${cursor}` : '';
      const response = await list(userId, `?limit=1${query}${suffix}`);
      expect(response.status).toBe(200);
      ids.push(...response.body.items.map((item: Item) => item.id));
      cursor = response.body.nextCursor;
    } while (cursor && ids.length < 20);
    return ids;
  }

  describe('list', () => {
    it('lists the inbox newest first with targets and unread count', async () => {
      const response = await list(ID.users.binh);
      expect(response.status).toBe(200);
      const items = response.body.items as Item[];
      expect(items.map((item) => item.id)).toEqual([N.binhChatRequest, N.binhGiangSubmitted, N.binhAnSubmitted, N.binhNovaMessage]);
      expect(response.body).toMatchObject({ unreadCount: 1, nextCursor: null });
      expect(byId(items, N.binhAnSubmitted)).toMatchObject({
        type: 'APPLICATION_SUBMITTED', actor: { id: ID.users.an }, readAt: null,
        target: { kind: 'APPLICATION', id: ID.applications.anToNovaMobilePending },
      });
      expect(byId(items, N.binhChatRequest)?.target).toEqual({ kind: 'CHAT_REQUEST', id: ID.chatRequests.linhToBinhAccepted });
      expect(byId(items, N.binhNovaMessage)?.target).toEqual({ kind: 'CONVERSATION', id: ID.conversations.novaTeam });
      expect(byId(items, N.binhGiangSubmitted)?.readAt).toMatch(/Z$/);
    });

    it('points accepted requests and messages to the conversation', async () => {
      const items = (await list(ID.users.linh)).body.items as Item[];
      const direct = { kind: 'CONVERSATION', id: ID.conversations.linhBinhDirect };
      expect(byId(items, N.linhChatAccepted)?.target).toEqual(direct);
      expect(byId(items, N.linhMessage)?.target).toEqual(direct);
    });

    it('returns system notifications without an actor', async () => {
      const minh = (await list(ID.users.minh)).body.items as Item[];
      expect(byId(minh, N.minhCompetitionRejected)).toMatchObject({
        type: 'COMPETITION_REJECTED', actor: null, target: { kind: 'RECRUITMENT_POST', id: ID.posts.saoMaiWebClosed },
      });
      const giang = (await list(ID.users.giang)).body.items as Item[];
      expect(byId(giang, N.giangClosed)?.actor).toBeNull();
    });

    it('keeps notifications whose target is no longer accessible', async () => {
      const items = (await list(ID.users.dat)).body.items as Item[];
      expect(items.map((item) => item.id)).toContain(N.datRejected);
    });

    it('filters unread notifications but counts the whole inbox', async () => {
      const response = await list(ID.users.binh, '?unreadOnly=true');
      expect(response.status).toBe(200);
      expect(response.body.items.map((item: Item) => item.id)).toEqual([N.binhAnSubmitted]);
      expect(response.body.unreadCount).toBe(1);
    });

    it('pages with a cursor bound to the caller and filter', async () => {
      const full = (await list(ID.users.binh)).body.items.map((item: Item) => item.id);
      expect(await walk(ID.users.binh, '')).toEqual(full);

      const unreadPage = await list(ID.users.binh, '?limit=1&unreadOnly=true');
      const allPage = await list(ID.users.binh, '?limit=1');
      expect((await list(ID.users.binh, `?limit=1&unreadOnly=false&cursor=${allPage.body.nextCursor}`)).status).toBe(200);
      const otherFilter = await list(ID.users.binh, `?limit=1&cursor=${allPage.body.nextCursor}&unreadOnly=true`);
      expect(otherFilter.status).toBe(400);
      expect(otherFilter.body.code).toBe('INVALID_CURSOR');
      expect(unreadPage.body.nextCursor).toBeNull();
      const otherUser = await list(ID.users.linh, `?limit=1&cursor=${allPage.body.nextCursor}`);
      expect(otherUser.status).toBe(400);
      expect(otherUser.body.code).toBe('INVALID_CURSOR');

      for (const query of ['?limit=51', '?unreadOnly=yes', '?foo=1']) {
        const invalid = await list(ID.users.binh, query);
        expect(invalid.status, query).toBe(422);
        expect(invalid.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('orders notifications with the same timestamp by id', async () => {
      const ids = await createProfiles(api.database, 4, 'Notification ties');
      profiles.push(...ids);
      const [recipient, ...senders] = ids as [string, ...string[]];
      const createdAt = new Date('2026-12-15T09:00:00.000Z');
      for (const senderId of senders) {
        const request = await api.database.chatRequest.create({ data: { senderId, recipientId: recipient, openingText: 'Xin chào' } });
        await api.database.notification.create({
          data: { recipientId: recipient, actorId: senderId, type: 'CHAT_REQUEST_RECEIVED', chatRequestId: request.id, createdAt },
        });
      }
      const expected = (await api.database.notification.findMany({ where: { recipientId: recipient }, select: { id: true } }))
        .map((item) => item.id).sort().reverse();
      expect(await walk(recipient, '')).toEqual(expected);
    });

    it('requires a profile', async () => {
      const response = await list(randomUUID());
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('PROFILE_REQUIRED');
    });
  });
});
