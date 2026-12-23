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
      expect(items.map((item) => item.id)).toEqual([N.binhChatRequest, N.binhGiangSubmitted, N.binhAnSubmitted]);
      expect(response.body).toMatchObject({ unreadCount: 1, nextCursor: null });
      expect(byId(items, N.binhAnSubmitted)).toMatchObject({
        type: 'APPLICATION_SUBMITTED', actor: { id: ID.users.an }, readAt: null,
        target: { kind: 'APPLICATION', id: ID.applications.anToNovaMobilePending },
      });
      expect(byId(items, N.binhChatRequest)?.target).toEqual({ kind: 'CHAT_REQUEST', id: ID.chatRequests.linhToBinhAccepted });
      expect(byId(items, N.binhGiangSubmitted)?.readAt).toMatch(/Z$/);
    });

    it('keeps message activity and historical chat acceptance out of the notification inbox', async () => {
      const items = (await list(ID.users.linh)).body.items as Item[];
      expect(items.map(({ id }) => id)).not.toContain(N.linhChatAccepted);
      expect(items.map(({ id }) => id)).not.toContain(N.linhMessage);
    });

    it('dismisses a notification for its recipient and excludes it from inbox counts', async () => {
      const [recipient, sender] = await createProfiles(api.database, 2, 'Notification dismissal') as [string, string];
      profiles.push(recipient, sender);
      const sent = await api.as(sender).post('/v1/chat-requests', { recipientId: recipient, text: 'Xin chào' }, randomUUID());
      expect(sent.status).toBe(201);
      const before = await list(recipient);
      const id = (before.body.items as Item[])[0]!.id;
      expect(before.body.unreadCount).toBe(1);
      const path = `/v1/notifications/${id}`;
      expect((await api.as(sender).delete(path)).status).toBe(404);
      expect((await api.as(recipient).delete(path)).status).toBe(204);
      expect((await api.as(recipient).delete(path)).status).toBe(204);
      expect((await list(recipient)).body).toMatchObject({ items: [], unreadCount: 0 });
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

  describe('mark as read', () => {
    const mark = (userId: string, id: string, body: object = { read: true }) =>
      api.as(userId).patch(`/v1/notifications/${id}`, body);

    type Pair = [string, string];
    type Inbox = { recipient: string; senders: Pair; requests: Pair; notifications: Pair };

    /**
     * Hồ sơ tạm nhận `count` (1 hoặc 2) thông báo CHAT_REQUEST_RECEIVED, theo thứ tự gửi (cũ trước).
     * Kiểu trả về là cặp để destructuring gọn; với `count = 1` chỉ dùng phần tử đầu.
     */
    async function inbox(count: 1 | 2): Promise<Inbox> {
      const ids = await createProfiles(api.database, count + 1, 'Notification inbox');
      profiles.push(...ids);
      const [recipient, ...senders] = ids as [string, ...string[]];
      const requests: string[] = [];
      const notifications: string[] = [];
      for (const sender of senders) {
        const sent = await api.as(sender).post('/v1/chat-requests', { recipientId: recipient, text: 'Xin chào' }, randomUUID());
        expect(sent.status).toBe(201);
        requests.push(sent.body.id);
        const row = await api.database.notification.findFirstOrThrow({ where: { recipientId: recipient, chatRequestId: sent.body.id } });
        notifications.push(row.id);
      }
      return { recipient, senders: senders as Pair, requests: requests as Pair, notifications: notifications as Pair };
    }

    it('marks once and keeps the first readAt', async () => {
      const { recipient, notifications: [id] } = await inbox(1);
      expect((await list(recipient)).body.unreadCount).toBe(1);
      const first = await mark(recipient, id);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ id, type: 'CHAT_REQUEST_RECEIVED', readAt: expect.stringMatching(/Z$/) });
      expect((await list(recipient, '?unreadOnly=true')).body).toMatchObject({ items: [], unreadCount: 0 });
      const again = await mark(recipient, id);
      expect(again.status).toBe(200);
      expect(again.body.readAt).toBe(first.body.readAt);
    });

    it('accepts an uppercase id', async () => {
      const { recipient, notifications: [id] } = await inbox(1);
      const response = await mark(recipient, id.toUpperCase());
      expect(response.status).toBe(200);
      expect(response.body.id).toBe(id);
    });

    it('hides other inboxes', async () => {
      const { recipient, senders: [sender], notifications: [id] } = await inbox(1);
      const other = await mark(sender, id);
      expect(other.status).toBe(404);
      expect(other.body.code).toBe('NOT_FOUND');
      expect((await mark(recipient, randomUUID())).status).toBe(404);
      const malformed = await mark(recipient, 'not-a-uuid');
      expect(malformed.status).toBe(400);
      expect(malformed.body.code).toBe('INVALID_REQUEST');
      expect((await list(recipient)).body.unreadCount).toBe(1);
    });

    it('validates the body', async () => {
      const { recipient, notifications: [id] } = await inbox(1);
      for (const body of [{ read: false }, {}, { read: 'true' }, { read: true, extra: 1 }]) {
        const response = await mark(recipient, id, body);
        expect(response.status, JSON.stringify(body)).toBe(422);
        expect(response.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('marks read after the target became inaccessible', async () => {
      const { recipient, requests: [requestId], notifications: [id] } = await inbox(1);
      const blocked = await api.as(recipient).post(`/v1/chat-requests/${requestId}/decision`, { decision: 'BLOCK' });
      expect(blocked.status).toBe(200);
      expect((await mark(recipient, id)).status).toBe(200);
    });

    it('never stores readAt before createdAt', async () => {
      const { recipient, notifications: [id] } = await inbox(1);
      await api.database.$executeRaw`UPDATE notification SET created_at = now() + interval '1 minute' WHERE notification_id = ${id}::uuid`;
      const response = await mark(recipient, id);
      expect(response.status).toBe(200);
      expect(Date.parse(response.body.readAt)).toBeGreaterThanOrEqual(Date.parse(response.body.createdAt));
    });

    it('keeps paging unread items while marking them read', async () => {
      const { recipient, notifications: [older, newer] } = await inbox(2);
      const first = await list(recipient, '?unreadOnly=true&limit=1');
      expect(first.body.items.map((item: Item) => item.id)).toEqual([newer]);
      expect((await mark(recipient, newer)).status).toBe(200);
      const second = await list(recipient, `?unreadOnly=true&limit=1&cursor=${first.body.nextCursor}`);
      expect(second.status).toBe(200);
      expect(second.body.items.map((item: Item) => item.id)).toEqual([older]);
    });

    it('records one readAt when two devices mark at once', async () => {
      const { recipient, notifications: [id] } = await inbox(1);
      const [a, b] = await Promise.all([mark(recipient, id), mark(recipient, id)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.readAt).toBe(b.body.readAt);
    });
  });
});
