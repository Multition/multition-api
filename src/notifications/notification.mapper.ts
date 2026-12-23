import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';
import { toUserSummary, userSummarySelect } from '../messaging/mappers.js';

export type Notification = components['schemas']['Notification'];
export type NotificationPage = components['schemas']['NotificationPage'];

/** Nạp người thực hiện và các bản ghi cần để đổi nguồn đã lưu thành đích mà app mở. */
export const notificationInclude = {
  actor: { select: userSummarySelect },
  message: { select: { conversationId: true } },
  chatRequest: { select: { directConversation: { select: { conversationId: true } } } },
} as const satisfies Prisma.NotificationInclude;

export type NotificationRow = Prisma.NotificationGetPayload<{ include: typeof notificationInclude }>;

function required(value: string | null | undefined, type: string): string {
  // CHECK `notification_source_matches_type` bảo đảm nguồn; thiếu nghĩa là dữ liệu hỏng, để lỗi ra 500.
  if (!value) throw new Error(`Notification of type ${type} has no target source.`);
  return value;
}

/** Đích theo MVP-CONTRACT: đơn → APPLICATION, yêu cầu mới → CHAT_REQUEST, chấp nhận và tin → CONVERSATION, xác minh → RECRUITMENT_POST. */
export function toNotificationTarget(row: NotificationRow): Notification['target'] {
  switch (row.type) {
    case 'APPLICATION_SUBMITTED':
    case 'APPLICATION_ACCEPTED':
    case 'APPLICATION_REJECTED':
    case 'APPLICATION_WITHDRAWN':
    case 'APPLICATION_CLOSED':
    case 'TEAM_MEMBER_REMOVED':
      return { kind: 'APPLICATION', id: required(row.applicationId, row.type) };
    case 'CHAT_REQUEST_RECEIVED':
      return { kind: 'CHAT_REQUEST', id: required(row.chatRequestId, row.type) };
    case 'CHAT_REQUEST_ACCEPTED':
      return { kind: 'CONVERSATION', id: required(row.chatRequest?.directConversation?.conversationId, row.type) };
    case 'MESSAGE_RECEIVED':
      return { kind: 'CONVERSATION', id: required(row.message?.conversationId, row.type) };
    case 'COMPETITION_VERIFIED':
    case 'COMPETITION_REJECTED':
    case 'COMPETITION_MERGED':
      return { kind: 'RECRUITMENT_POST', id: required(row.recruitmentPostId, row.type) };
  }
}

export function toNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    type: row.type,
    actor: row.actor ? toUserSummary(row.actor) : null,
    target: toNotificationTarget(row),
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
}
