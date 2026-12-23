import { describe, expect, it } from 'vitest';

import type { NotificationType } from '../src/generated/prisma/enums.js';
import { toNotification, toNotificationTarget, type NotificationRow } from '../src/notifications/notification.mapper.js';

const ids = {
  notification: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a01',
  recipient: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a02',
  actor: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a03',
  application: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a04',
  chatRequest: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a05',
  message: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a06',
  post: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a07',
  direct: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a08',
  team: '0b6f6a3e-0f3c-4c7d-9a54-6f2f7d3e9a09',
};

function row(type: NotificationType, overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: ids.notification, recipientId: ids.recipient, actorId: ids.actor, type,
    applicationId: null, chatRequestId: null, messageId: null, recruitmentPostId: null,
    createdAt: new Date('2026-12-16T03:00:00.000Z'), readAt: null, dismissedAt: null,
    actor: { userId: ids.actor, displayName: 'Bình', avatarUrl: null },
    message: null, chatRequest: null,
    ...overrides,
  };
}

describe('notification target', () => {
  it.each([
    'APPLICATION_SUBMITTED', 'APPLICATION_ACCEPTED', 'APPLICATION_REJECTED', 'APPLICATION_WITHDRAWN', 'APPLICATION_CLOSED', 'TEAM_MEMBER_REMOVED',
  ] as const)('opens the application for %s', (type) => {
    expect(toNotificationTarget(row(type, { applicationId: ids.application })))
      .toEqual({ kind: 'APPLICATION', id: ids.application });
  });

  it('opens the pending chat request for CHAT_REQUEST_RECEIVED', () => {
    expect(toNotificationTarget(row('CHAT_REQUEST_RECEIVED', { chatRequestId: ids.chatRequest })))
      .toEqual({ kind: 'CHAT_REQUEST', id: ids.chatRequest });
  });

  it('opens the direct conversation for CHAT_REQUEST_ACCEPTED', () => {
    const accepted = row('CHAT_REQUEST_ACCEPTED', {
      chatRequestId: ids.chatRequest, chatRequest: { directConversation: { conversationId: ids.direct } },
    });
    expect(toNotificationTarget(accepted)).toEqual({ kind: 'CONVERSATION', id: ids.direct });
  });

  it('opens the conversation of the message for MESSAGE_RECEIVED', () => {
    const received = row('MESSAGE_RECEIVED', { messageId: ids.message, message: { conversationId: ids.team } });
    expect(toNotificationTarget(received)).toEqual({ kind: 'CONVERSATION', id: ids.team });
  });

  it.each(['COMPETITION_VERIFIED', 'COMPETITION_REJECTED', 'COMPETITION_MERGED'] as const)(
    'opens the latest recruitment post for %s', (type) => {
      expect(toNotificationTarget(row(type, { recruitmentPostId: ids.post })))
        .toEqual({ kind: 'RECRUITMENT_POST', id: ids.post });
    },
  );

  it('fails loudly when an accepted request has no conversation', () => {
    const broken = row('CHAT_REQUEST_ACCEPTED', { chatRequestId: ids.chatRequest, chatRequest: { directConversation: null } });
    expect(() => toNotificationTarget(broken)).toThrow();
  });
});

describe('notification payload', () => {
  it('serializes the actor, target and timestamps', () => {
    const read = row('APPLICATION_SUBMITTED', {
      applicationId: ids.application, readAt: new Date('2026-12-16T04:00:00.000Z'),
    });
    expect(toNotification(read)).toEqual({
      id: ids.notification,
      type: 'APPLICATION_SUBMITTED',
      actor: { id: ids.actor, displayName: 'Bình', avatarUrl: null },
      target: { kind: 'APPLICATION', id: ids.application },
      createdAt: '2026-12-16T03:00:00.000Z',
      readAt: '2026-12-16T04:00:00.000Z',
    });
  });

  it('uses a null actor and readAt for unread system notifications', () => {
    const system = row('APPLICATION_CLOSED', { applicationId: ids.application, actorId: null, actor: null });
    expect(toNotification(system)).toMatchObject({ actor: null, readAt: null });
  });
});
