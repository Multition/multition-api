import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { recordNotifications } from '../src/notifications/record-notifications.js';
import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';

describe.runIf(Boolean(process.env.DATABASE_URL))('recordNotifications', () => {
  let api: TestApi;
  let sender: string;
  let recipient: string;
  const chatRequestId = randomUUID();

  beforeAll(async () => {
    api = await startApi();
    const [a, b] = await createProfiles(api.database, 2);
    sender = a!;
    recipient = b!;
    await api.database.chatRequest.create({
      data: { id: chatRequestId, senderId: sender, recipientId: recipient, openingText: 'Xin chào' },
    });
  });

  afterAll(async () => {
    try {
      await cleanupProfiles(api.database, [sender, recipient]);
    } finally {
      await api?.close();
    }
  });

  const event = () => ({
    recipientId: recipient, actorId: sender, type: 'CHAT_REQUEST_RECEIVED' as const, chatRequestId,
  });

  it('writes one notification per event even when called twice', async () => {
    const first = await api.database.$transaction((tx) => recordNotifications(tx, [event()]));
    const second = await api.database.$transaction((tx) => recordNotifications(tx, [event()]));
    expect([first, second]).toEqual([1, 0]);
    expect(await api.database.notification.count({ where: { chatRequestId } })).toBe(1);
  });

  it('skips notifying the actor about their own action', async () => {
    const written = await api.database.$transaction((tx) => recordNotifications(tx, [
      { recipientId: sender, actorId: sender, type: 'CHAT_REQUEST_ACCEPTED', chatRequestId },
    ]));
    expect(written).toBe(0);
    expect(await api.database.notification.count({ where: { recipientId: sender } })).toBe(0);
  });

  it('starts an API that accepts signed test tokens', async () => {
    const response = await api.as(sender).get('/v1/me');
    expect(response.status).toBe(200);
    expect(response.body.userId).toBe(sender);
  });
});
