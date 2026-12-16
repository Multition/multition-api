import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { createCursorPage } from '../http/cursor-page.js';
import type { ListNotificationsQuery } from './dto.js';
import { notificationInclude, toNotification, type NotificationPage } from './notification.mapper.js';

const positionSchema = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

@Injectable()
export class NotificationsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /** Trang thông báo mới nhất trước, cùng tổng số chưa đọc của cả hộp, đọc trên một snapshot. */
  list(userId: string, query: ListNotificationsQuery): Promise<NotificationPage> {
    const page = createCursorPage(query, { list: 'notifications', userId, filters: { unreadOnly: query.unreadOnly } }, positionSchema);
    const after = page.after && { createdAt: new Date(page.after.createdAt), id: page.after.id };
    const where: Prisma.NotificationWhereInput = {
      recipientId: userId,
      ...(query.unreadOnly ? { readAt: null } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    };

    return this.database.$transaction(async (tx) => {
      const rows = await tx.notification.findMany({
        where, include: notificationInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.take,
      });
      const unreadCount = await tx.notification.count({ where: { recipientId: userId, readAt: null } });
      const result = page.finish(rows, (row) => ({ createdAt: row.createdAt.toISOString(), id: row.id }));
      return { items: result.items.map(toNotification), nextCursor: result.nextCursor, unreadCount };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}
