import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';

describe.runIf(Boolean(process.env.DATABASE_URL))('chat requests API', () => {
  let api: TestApi;
  let a: string;
  let b: string;
  let c: string;
  let d: string;
  const noProfile = randomUUID();
  let pendingId: string;

  beforeAll(async () => {
    api = await startApi({ seedDemo: true });
    const ids = await createProfiles(api.database, 4, 'Chat request');
    [a, b, c, d] = ids as [string, string, string, string];
  }, 30_000);

  afterAll(async () => {
    if (!api) return;
    try {
      await cleanupProfiles(api.database, [a, b, c, d]);
    } finally {
      await api.close();
    }
  });

  const send = (from: string, body: object, key: string = randomUUID()) =>
    api.as(from).post('/v1/chat-requests', body, key);

  it('requires a completed profile', async () => {
    const response = await api.as(noProfile).get('/v1/chat-requests');
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('PROFILE_REQUIRED');
  });

  it('sends a request, notifies the recipient and replays the same key', async () => {
    const key = randomUUID();
    const body = { recipientId: b, text: '  Chào bạn, mình muốn hỏi về đội.  ' };
    const first = await send(a, body, key);
    expect(first.status).toBe(201);
    expect(first.headers.location).toBe(`/v1/chat-requests/${first.body.id}`);
    expect(first.body).toMatchObject({
      sender: { id: a, displayName: 'Chat request 1', avatarUrl: null },
      recipient: { id: b },
      text: 'Chào bạn, mình muốn hỏi về đội.',
      recruitmentPostId: null,
      status: 'PENDING',
      conversationId: null,
      createdAt: expect.stringMatching(/Z$/),
    });
    pendingId = first.body.id;

    const replay = await api.as(a).post('/v1/chat-requests/', { text: body.text, recipientId: body.recipientId }, key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(pendingId);

    const notifications = await api.database.notification.findMany({ where: { recipientId: b } });
    expect(notifications).toEqual([
      expect.objectContaining({ type: 'CHAT_REQUEST_RECEIVED', actorId: a, chatRequestId: pendingId, readAt: null }),
    ]);

    const reused = await send(a, { ...body, text: body.text.trim() }, key);
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('requires an Idempotency-Key header', async () => {
    const response = await api.as(a).post('/v1/chat-requests', { recipientId: c, text: 'Hi' });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INVALID_REQUEST');
  });

  it('points the reverse direction at the pending request', async () => {
    const response = await send(b, { recipientId: a, text: 'Chào lại' });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'CHAT_REQUEST_PENDING', resource: { kind: 'CHAT_REQUEST', id: pendingId },
    });
  });

  it('keeps one pending request when two members message each other at once', async () => {
    const [x, y] = await createProfiles(api.database, 2, 'Race');
    try {
      const responses = await Promise.all([
        send(x!, { recipientId: y!, text: 'Chào' }),
        send(y!, { recipientId: x!, text: 'Chào' }),
      ]);
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
      const winner = responses.find((r) => r.status === 201)!;
      const loser = responses.find((r) => r.status === 409)!;
      expect(loser.body).toMatchObject({
        code: 'CHAT_REQUEST_PENDING', resource: { kind: 'CHAT_REQUEST', id: winner.body.id },
      });
      expect(await api.database.chatRequest.count({ where: { senderId: { in: [x!, y!] } } })).toBe(1);
    } finally {
      await cleanupProfiles(api.database, [x!, y!]);
    }
  });

  it('validates the recipient, the post and the text', async () => {
    const self = await send(a, { recipientId: a.toUpperCase(), text: 'Hi' });
    expect(self.status).toBe(422);
    expect(self.body.errors).toEqual([expect.objectContaining({ field: 'recipientId' })]);

    expect((await send(a, { recipientId: randomUUID(), text: 'Hi' })).status).toBe(404);
    expect((await send(a, { recipientId: c, text: 'Hi', recruitmentPostId: randomUUID() })).status).toBe(404);
    expect((await send(a, { recipientId: c, text: 'Hi', recruitmentPostId: null })).status).toBe(422);

    const blank = await send(a, { recipientId: c, text: '   ' });
    expect(blank.status).toBe(422);
    expect(blank.body.errors).toEqual([expect.objectContaining({ field: 'text' })]);
    expect((await send(a, { recipientId: c, text: 'x'.repeat(2001) })).status).toBe(422);
    expect((await send(a, { recipientId: c, text: 'a'.repeat(1995) + '❤️'.repeat(5) })).status).toBe(422);
    expect((await send(a, { recipientId: c, text: 'Hi', extra: true })).status).toBe(422);
  });

  it('keeps the recruitment post context', async () => {
    const response = await send(c, { recipientId: d, text: 'Hỏi về bài Orbit', recruitmentPostId: ID.posts.orbitDesignerOpen });
    expect(response.status).toBe(201);
    expect(response.body.recruitmentPostId).toBe(ID.posts.orbitDesignerOpen);
  });

  it('allows a new request once an ignore is older than 24 hours', async () => {
    const decidedAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await api.database.chatRequest.create({
      data: { senderId: a, recipientId: c, openingText: 'Cũ', decision: 'IGNORE', createdAt: decidedAt, decidedAt },
    });
    const response = await send(a, { recipientId: c, text: 'Thử lại sau một ngày' });
    expect(response.status).toBe(201);
  });

  it('maps blocked pairs and existing direct chats from the seed', async () => {
    for (const [from, to] of [[ID.users.minh, ID.users.phuong], [ID.users.phuong, ID.users.minh]] as const) {
      const response = await send(from, { recipientId: to, text: 'Hi' });
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('CHAT_UNAVAILABLE');
      expect(response.body.resource).toBeUndefined();
    }
    const existing = await send(ID.users.linh, { recipientId: ID.users.binh, text: 'Hi' });
    expect(existing.status).toBe(409);
    expect(existing.body).toMatchObject({
      code: 'DIRECT_CONVERSATION_EXISTS',
      resource: { kind: 'CONVERSATION', id: ID.conversations.linhBinhDirect },
    });
  });

  it('shows a request only to its two members', async () => {
    expect((await api.as(a).get(`/v1/chat-requests/${pendingId}`)).status).toBe(200);
    const asRecipient = await api.as(b).get(`/v1/chat-requests/${pendingId}`);
    expect(asRecipient.status).toBe(200);
    expect(asRecipient.body.id).toBe(pendingId);
    const stranger = await api.as(c).get(`/v1/chat-requests/${pendingId}`);
    expect(stranger.status).toBe(404);
    expect(stranger.body.code).toBe('NOT_FOUND');
    expect((await api.as(a).get('/v1/chat-requests/abc')).status).toBe(400);
  });

  it('lists requests by direction and status with scoped cursors', async () => {
    const sent = await api.as(a).get('/v1/chat-requests?direction=SENT');
    expect(sent.status).toBe(200);
    expect(sent.body.items.map((r: { id: string }) => r.id)).toContain(pendingId);
    expect(sent.body.nextCursor).toBeNull();

    const received = await api.as(b).get('/v1/chat-requests');
    expect(received.body.items.map((r: { id: string }) => r.id)).toEqual([pendingId]);

    const closed = await api.as(a).get('/v1/chat-requests?direction=SENT&status=CLOSED');
    expect(closed.body).toEqual({ items: [expect.objectContaining({ status: 'CLOSED' })], nextCursor: null });

    const firstPage = await api.as(a).get('/v1/chat-requests?direction=SENT&limit=1');
    expect(firstPage.body.items).toHaveLength(1);
    expect(firstPage.body.nextCursor).toEqual(expect.any(String));
    const secondPage = await api.as(a).get(`/v1/chat-requests?direction=SENT&limit=1&cursor=${firstPage.body.nextCursor}`);
    expect(secondPage.body.items[0].id).not.toBe(firstPage.body.items[0].id);

    const wrongScope = await api.as(a).get(`/v1/chat-requests?direction=RECEIVED&limit=1&cursor=${firstPage.body.nextCursor}`);
    expect(wrongScope.status).toBe(400);
    expect(wrongScope.body.code).toBe('INVALID_CURSOR');
    expect((await api.as(a).get('/v1/chat-requests?limit=51')).status).toBe(422);
    expect((await api.as(a).get('/v1/chat-requests?direction=UP')).status).toBe(422);
  });
});
