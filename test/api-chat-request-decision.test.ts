import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';

describe.runIf(Boolean(process.env.DATABASE_URL))('chat request decisions API', () => {
  let api: TestApi;
  let a: string;
  let b: string;
  let c: string;

  beforeAll(async () => {
    api = await startApi();
  });

  afterAll(async () => {
    await api?.close();
  });

  // Mỗi ca dùng ba hồ sơ mới để trạng thái của cặp không ảnh hưởng ca khác.
  let profiles: string[] = [];
  async function freshTrio() {
    profiles = await createProfiles(api.database, 3, 'Decision');
    [a, b, c] = profiles as [string, string, string];
  }
  afterEach(async () => {
    await cleanupProfiles(api.database, profiles);
    profiles = [];
  });

  const send = (from: string, to: string, text = 'Chào bạn') =>
    api.as(from).post('/v1/chat-requests', { recipientId: to, text }, randomUUID());
  const decide = (as: string, id: string, decision: string) =>
    api.as(as).post(`/v1/chat-requests/${id}/decision`, { decision });

  it('accepts once and retains the opening message for both participants', async () => {
    await freshTrio();
    const request = (await send(a, b, 'Lời mở đầu')).body;

    const accepted = await decide(b, request.id, 'ACCEPT');
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({ id: request.id, status: 'ACCEPTED', conversationId: expect.any(String) });
    const conversationId = accepted.body.conversationId as string;

    const stored = await api.database.chatRequest.findUniqueOrThrow({ where: { id: request.id } });
    const messages = await api.database.message.findMany({ where: { conversationId } });
    expect(messages).toEqual([expect.objectContaining({
      senderId: a, text: 'Lời mở đầu', openingRequestId: request.id, createdAt: stored.decidedAt,
    })]);
    const toSender = await api.database.notification.findMany({ where: { recipientId: a } });
    expect(toSender).toEqual([]);

    const again = await decide(b, request.id, 'ACCEPT');
    expect(again.status).toBe(200);
    expect(again.body.conversationId).toBe(conversationId);
    expect(await api.database.message.count({ where: { conversationId } })).toBe(1);
    expect(await api.database.notification.count({ where: { recipientId: b, type: 'CHAT_REQUEST_RECEIVED' } })).toBe(1);
    expect(await api.database.notification.count({ where: { recipientId: b, type: 'MESSAGE_RECEIVED' } })).toBe(0);
    const reply = await api.as(b).post(`/v1/conversations/${conversationId}/messages`, { text: 'Chào bạn' }, randomUUID());
    expect(reply.status).toBe(201);
    expect((await api.as(a).get(`/v1/conversations/${conversationId}/messages`)).body.items.map(({ text }: { text: string }) => text))
      .toEqual(['Chào bạn', 'Lời mở đầu']);
  });

  it('keeps one conversation when the recipient accepts twice at once', async () => {
    await freshTrio();
    const request = (await send(a, b)).body;
    const responses = await Promise.all([decide(b, request.id, 'ACCEPT'), decide(b, request.id, 'ACCEPT')]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(responses[0]!.body.conversationId).toBe(responses[1]!.body.conversationId);
    expect(await api.database.directConversation.count({ where: { requestId: request.id } })).toBe(1);
    expect(await api.database.message.count({ where: { openingRequestId: request.id } })).toBe(1);
  });

  it('closes an ignored request and starts the sender cooldown only', async () => {
    await freshTrio();
    const request = (await send(a, b)).body;
    const ignored = await decide(b, request.id, 'IGNORE');
    expect(ignored.status).toBe(200);
    expect(ignored.body).toMatchObject({ status: 'CLOSED', conversationId: null });
    expect(await api.database.notification.count({ where: { recipientId: a } })).toBe(0);

    const conflicting = await decide(b, request.id, 'ACCEPT');
    expect(conflicting.status).toBe(409);
    expect(conflicting.body.code).toBe('CHAT_REQUEST_NOT_PENDING');
    expect((await decide(b, request.id, 'IGNORE')).status).toBe(200);

    const retry = await send(a, b);
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe('CHAT_UNAVAILABLE');
    expect((await send(b, a)).status).toBe(201);
  });

  it('blocks new requests in both directions', async () => {
    await freshTrio();
    const request = (await send(a, b)).body;
    const blocked = await decide(b, request.id, 'BLOCK');
    expect(blocked.body.status).toBe('CLOSED');
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const response = await send(from, to);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('CHAT_UNAVAILABLE');
    }
  });

  it('lets only the recipient decide', async () => {
    await freshTrio();
    const request = (await send(a, b)).body;
    const bySender = await decide(a, request.id, 'ACCEPT');
    expect(bySender.status).toBe(403);
    expect(bySender.body.code).toBe('FORBIDDEN');
    expect((await decide(c, request.id, 'ACCEPT')).status).toBe(404);
    expect((await decide(b, randomUUID(), 'ACCEPT')).status).toBe(404);
    expect((await decide(b, request.id, 'MAYBE')).status).toBe(422);
    expect((await api.as(b).get(`/v1/chat-requests/${request.id}`)).body.status).toBe('PENDING');
  });
});
