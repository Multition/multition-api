import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';

describe.runIf(Boolean(process.env.DATABASE_URL))('messages API', () => {
  let api: TestApi;
  let a: string;
  let b: string;
  let c: string;
  let abConversation: string;
  let acConversation: string;

  async function openChat(from: string, to: string, text: string) {
    const request = await api.as(from).post('/v1/chat-requests', { recipientId: to, text }, randomUUID());
    const accepted = await api.as(to).post(`/v1/chat-requests/${request.body.id}/decision`, { decision: 'ACCEPT' });
    return accepted.body.conversationId as string;
  }

  beforeAll(async () => {
    api = await startApi({ seedDemo: true });
    [a, b, c] = await createProfiles(api.database, 3, 'Messages') as [string, string, string];
    abConversation = await openChat(a, b, 'Lời mở đầu A–B');
    acConversation = await openChat(a, c, 'Lời mở đầu A–C');
  }, 30_000);

  afterAll(async () => {
    if (!api) return;
    try {
      await cleanupProfiles(api.database, [a, b, c]);
    } finally {
      await api.close();
    }
  });

  const path = (conversationId: string) => `/v1/conversations/${conversationId}/messages`;
  const sendMessage = (from: string, conversationId: string, text: string, key: string = randomUUID()) =>
    api.as(from).post(path(conversationId), { text }, key);
  const messageNotifications = (recipientId: string) =>
    api.database.notification.count({ where: { recipientId, type: 'MESSAGE_RECEIVED' } });

  it('sends a trimmed message and notifies only the other reader', async () => {
    const key = randomUUID();
    const first = await sendMessage(a, abConversation, '  chào  ', key);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      conversationId: abConversation, text: 'chào', sender: { id: a }, createdAt: expect.stringMatching(/Z$/),
    });
    expect(await messageNotifications(b)).toBe(1);
    expect(await messageNotifications(a)).toBe(0);

    const replay = await sendMessage(a, abConversation.toUpperCase(), '  chào  ', key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    expect(await messageNotifications(b)).toBe(1);

    const reused = await sendMessage(a, abConversation, 'chào', key);
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const otherConversation = await sendMessage(a, acConversation, 'chào', key);
    expect(otherConversation.status).toBe(201);
  });

  it('stores one message when the same key is sent twice at once', async () => {
    const key = randomUUID();
    const responses = await Promise.all([
      sendMessage(b, abConversation, 'gửi trùng', key),
      sendMessage(b, abConversation, 'gửi trùng', key),
    ]);
    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect([200, 409]).toContain(statuses.find((status) => status !== 201));
    const late = responses.find((r) => r.status === 409);
    if (late) expect(late.body.code).toBe('REQUEST_IN_PROGRESS');
    expect(await api.database.message.count({ where: { conversationId: abConversation, text: 'gửi trùng' } })).toBe(1);
  });

  it('rejects outsiders and invalid text', async () => {
    const outsider = await sendMessage(c, abConversation, 'xen vào');
    expect(outsider.status).toBe(404);
    expect(outsider.body.code).toBe('NOT_FOUND');
    expect((await sendMessage(a, randomUUID(), 'hi')).status).toBe(404);
    const blank = await sendMessage(a, abConversation, '   ');
    expect(blank.status).toBe(422);
    expect(blank.body.errors).toEqual([expect.objectContaining({ field: 'text' })]);
    expect((await sendMessage(a, abConversation, 'x'.repeat(2001))).status).toBe(422);
    // 2005 code point: class-validator đếm emoji có variation selector ngắn hơn VARCHAR(2000) của PostgreSQL.
    const emoji = await sendMessage(a, abConversation, 'a'.repeat(1995) + '❤️'.repeat(5));
    expect(emoji.status).toBe(422);
    expect(emoji.body.errors).toEqual([expect.objectContaining({ field: 'text' })]);
    expect((await sendMessage(a, abConversation, 'a'.repeat(1990) + '❤️'.repeat(5))).status).toBe(201);
    expect((await sendMessage(a, abConversation, 'x'.repeat(2000))).status).toBe(201);
    expect((await api.as(a).post(path(abConversation), { text: 'không có key' })).status).toBe(400);
  });

  it('pages history newest first down to the opening message', async () => {
    const all: { id: string; text: string; createdAt: string }[] = [];
    let cursor: string | null = null;
    do {
      const response = await api.as(b).get(`${path(abConversation)}?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(response.status).toBe(200);
      expect(response.body.items.length).toBeLessThanOrEqual(2);
      all.push(...response.body.items);
      cursor = response.body.nextCursor;
    } while (cursor);

    expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
    expect(all.at(-1)?.text).toBe('Lời mở đầu A–B');
    const times = all.map((m) => m.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(all).toHaveLength(await api.database.message.count({ where: { conversationId: abConversation } }));

    expect((await api.as(c).get(path(abConversation))).status).toBe(404);
    expect((await api.as(b).get(`${path(abConversation)}?limit=51`)).status).toBe(422);
  });

  it('keeps the history of a member who left but hides it from them', async () => {
    expect((await api.as(ID.users.dat).get(path(ID.conversations.bitwiseTeam))).status).toBe(404);
    const member = await api.as(ID.users.ngoc).get(path(ID.conversations.bitwiseTeam));
    expect(member.status).toBe(200);
    expect(member.body.items.map((m: { id: string }) => m.id)).toContain(ID.messages.bitwiseDatLeaving);
  });
});
