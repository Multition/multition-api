import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import type { ListNotificationsQuery } from './dto.js';
import { notificationInclude, toNotification, type Notification, type NotificationPage } from './notification.mapper.js';

const positionSchema = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

const visibleInbox = {
  dismissedAt: null,
  type: { notIn: ['MESSAGE_RECEIVED', 'CHAT_REQUEST_ACCEPTED'] },
} satisfies Prisma.NotificationWhereInput;

function notificationNotFound() {
  return new ApiProblem({
    status: 404, code: 'NOT_FOUND', title: 'Notification not found',
    detail: 'The notification does not exist or is not in your inbox.',
  });
}

@Injectable()
export class NotificationsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /** Trang thông báo mới nhất trước, cùng tổng số chưa đọc của cả hộp, đọc trên một snapshot. */
  list(userId: string, query: ListNotificationsQuery): Promise<NotificationPage> {
    const page = createCursorPage(query, { list: 'notifications', userId, filters: { unreadOnly: query.unreadOnly } }, positionSchema);
    const after = page.after && { createdAt: new Date(page.after.createdAt), id: page.after.id };
    const where: Prisma.NotificationWhereInput = {
      recipientId: userId,
      ...visibleInbox,
      ...(query.unreadOnly ? { readAt: null } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    };

    return this.database.$transaction(async (tx) => {
      const rows = await tx.notification.findMany({
        where, include: notificationInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.take,
      });
      const unreadCount = await tx.notification.count({ where: { recipientId: userId, ...visibleInbox, readAt: null } });
      const result = page.finish(rows, (row) => ({ createdAt: row.createdAt.toISOString(), id: row.id }));
      return { items: result.items.map(toNotification), nextCursor: result.nextCursor, unreadCount };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /**
   * Chỉ người nhận được đánh dấu; gọi lại giữ mốc đọc đầu. `read_at` lấy giờ database và không sớm hơn
   * `created_at`, nên CHECK `notification_read_after_created` đứng vững khi đồng hồ API lệch.
   */
  markRead(userId: string, notificationId: string): Promise<Notification> {
    return this.database.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE notification SET read_at = GREATEST(now(), created_at)
        WHERE notification_id = ${notificationId}::uuid AND recipient_id = ${userId}::uuid AND read_at IS NULL`;
      const row = await tx.notification.findFirst({ where: { id: notificationId, recipientId: userId }, include: notificationInclude });
      if (!row) throw notificationNotFound();
      return toNotification(row);
    });
  }

  async dismiss(userId: string, notificationId: string): Promise<void> {
    const count = await this.database.$executeRaw`
      UPDATE notification SET dismissed_at = COALESCE(dismissed_at, GREATEST(now(), created_at))
      WHERE notification_id = ${notificationId}::uuid AND recipient_id = ${userId}::uuid
        AND type NOT IN ('MESSAGE_RECEIVED', 'CHAT_REQUEST_ACCEPTED')`;
    if (!count) throw notificationNotFound();
  }
}
