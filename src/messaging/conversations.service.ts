import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import { createCursorPage } from '../http/cursor-page.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import { notFound } from './chat-requests.service.js';
import { accessibleConversationRows, findAccessibleConversation, listAccessibleConversations, toConversation } from './conversation-access.js';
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

  async unread(userId: string): Promise<{ conversationIds: string[]; requestIds: string[] }> {
    const entries = await this.database.$queryRaw<{ kind: 'CONVERSATION' | 'REQUEST'; id: string }[]>`
      SELECT DISTINCT 'CONVERSATION' AS kind, m.conversation_id AS id
      FROM notification n
      JOIN message m ON m.message_id = n.message_id
      JOIN (${accessibleConversationRows(userId)}) c ON c.id = m.conversation_id
      WHERE n.recipient_id = ${userId}::uuid AND n.type = 'MESSAGE_RECEIVED' AND n.read_at IS NULL
      UNION ALL
      SELECT 'REQUEST', r.request_id
      FROM notification n
      JOIN chat_request r ON r.request_id = n.chat_request_id AND r.recipient_id = n.recipient_id
      WHERE n.recipient_id = ${userId}::uuid AND n.type = 'CHAT_REQUEST_RECEIVED'
        AND n.read_at IS NULL AND r.decision IS NULL`;
    return {
      conversationIds: entries.filter(({ kind }) => kind === 'CONVERSATION').map(({ id }) => id),
      requestIds: entries.filter(({ kind }) => kind === 'REQUEST').map(({ id }) => id),
    };
  }

  async markRead(userId: string, conversationId: string, messageId: string): Promise<void> {
    await this.database.$transaction(async (tx) => {
      const access = await findAccessibleConversation(tx, conversationId, userId, { lock: true });
      if (!access) throw notFound();
      const anchor = await tx.message.findFirst({ where: { id: messageId, conversationId }, select: { id: true, createdAt: true } });
      if (!anchor) throw notFound();
      await tx.$executeRaw`
        UPDATE notification n SET read_at = GREATEST(now(), n.created_at)
        FROM message m
        WHERE n.message_id = m.message_id AND n.recipient_id = ${userId}::uuid
          AND n.type = 'MESSAGE_RECEIVED' AND n.read_at IS NULL
          AND m.conversation_id = ${conversationId}::uuid
          AND (m.created_at, m.message_id) <= (${anchor.createdAt}::timestamptz, ${anchor.id}::uuid)`;
    });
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
