import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import { createCursorPage } from '../http/cursor-page.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import { notFound } from './chat-requests.service.js';
import { findAccessibleConversation, listAccessibleConversations, toConversation } from './conversation-access.js';
import type { ListConversationsQuery, PageQuery, SendMessageDto } from './dto.js';
import { messageInclude, toMessage, type Conversation, type ConversationPage, type Message, type MessagePage } from './mappers.js';

const conversationPosition = z.object({ activityAt: z.iso.datetime(), id: z.uuid() });
const messagePosition = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

@Injectable()
export class ConversationsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  async list(userId: string, query: ListConversationsQuery): Promise<ConversationPage> {
    const kind = query.kind ?? null;
    const page = createCursorPage(query, { list: 'conversations', userId, filters: { kind } }, conversationPosition);
    const rows = await listAccessibleConversations(this.database, userId, { kind, after: page.after, take: page.take });
    const { items, nextCursor } = page.finish(rows, (row) => ({ activityAt: row.activityAt.toISOString(), id: row.access.id }));
    return { items: items.map((row) => toConversation(row.access)), nextCursor };
  }

  async get(userId: string, conversationId: string): Promise<Conversation> {
    const access = await findAccessibleConversation(this.database, conversationId, userId);
    if (!access) throw notFound();
    return toConversation(access);
  }

  async listMessages(userId: string, conversationId: string, query: PageQuery): Promise<MessagePage> {
    const access = await findAccessibleConversation(this.database, conversationId, userId);
    if (!access) throw notFound();
    const page = createCursorPage(query, { list: 'messages', userId, filters: { conversationId } }, messagePosition);
    const after = page.after;
    const rows = await this.database.message.findMany({
      where: {
        conversationId,
        ...(after ? {
          OR: [
            { createdAt: { lt: new Date(after.createdAt) } },
            { createdAt: new Date(after.createdAt), id: { lt: after.id } },
          ],
        } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.take,
      include: messageInclude,
    });
    const { items, nextCursor } = page.finish(rows, (row) => ({ createdAt: row.createdAt.toISOString(), id: row.id }));
    return { items: items.map(toMessage), nextCursor };
  }

  /**
   * Quyền gửi được kiểm tra lại trong giao dịch ghi (khóa membership với chat đội). Gửi lại cùng key trả tin đã lưu
   * nếu người gọi vẫn còn quyền đọc, nên mỗi người nhận có đúng một thông báo cho mỗi tin.
   */
  sendMessage(
    userId: string, conversationId: string, key: unknown, dto: SendMessageDto, requestHash: string,
  ): Promise<{ status: 200 | 201; body: Message }> {
    return this.idempotency.execute({
      userId, method: 'POST', path: `/v1/conversations/${conversationId}/messages`, key, requestHash,
      resultKind: 'MESSAGE',
      write: async (tx) => {
        const access = await findAccessibleConversation(tx, conversationId, userId, { lock: true });
        if (!access) throw notFound();
        const row = await tx.message.create({
          data: { conversationId, senderId: userId, text: dto.text },
          include: messageInclude,
        });
        await recordNotifications(tx, access.readerIds.map((recipientId) => ({
          recipientId, actorId: userId, type: 'MESSAGE_RECEIVED' as const, messageId: row.id,
        })));
        return { id: row.id, body: toMessage(row) };
      },
      replay: async (tx, id) => {
        const access = await findAccessibleConversation(tx, conversationId, userId);
        if (!access) throw notFound();
        const row = await tx.message.findFirst({ where: { id, conversationId, senderId: userId }, include: messageInclude });
        if (!row) throw notFound();
        return toMessage(row);
      },
    });
  }
}
