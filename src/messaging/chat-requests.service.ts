import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';
import { createCursorPage } from '../http/cursor-page.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { recordNotifications } from '../notifications/record-notifications.js';
import type { ChatRequestDecision, ListChatRequestsQuery, SendChatRequestDto } from './dto.js';
import { chatRequestInclude, toChatRequest, type ChatRequest, type ChatRequestPage } from './mappers.js';

const ignoreCooldownMs = 24 * 60 * 60 * 1000;
const position = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

type Db = Prisma.TransactionClient | DatabaseService;

export function notFound() {
  return new ApiProblem({
    status: 404, code: 'NOT_FOUND', title: 'Not found', detail: 'The requested resource is unavailable.',
  });
}

function chatUnavailable() {
  return new ApiProblem({
    status: 409, code: 'CHAT_UNAVAILABLE', title: 'Chat unavailable',
    detail: 'A direct chat request cannot be sent to this member right now.',
  });
}

/** Yêu cầu còn hiệu lực của cặp, không phân biệt chiều: đang chờ, đã chấp nhận hoặc đã chặn (khớp unique theo cặp). */
export function findLivePairRequest(db: Db, first: string, second: string) {
  return db.chatRequest.findFirst({
    where: {
      OR: [{ senderId: first, recipientId: second }, { senderId: second, recipientId: first }],
      // `decision IS DISTINCT FROM 'IGNORE'`: NOT { decision: 'IGNORE' } của Prisma loại cả dòng NULL (đang chờ).
      AND: { OR: [{ decision: null }, { decision: { in: ['ACCEPT', 'BLOCK'] } }] },
    },
    include: { directConversation: { select: { conversationId: true } } },
  });
}

async function pairConflict(db: Db, first: string, second: string): Promise<ApiProblem | null> {
  const live = await findLivePairRequest(db, first, second);
  if (!live) return null;
  if (live.decision === null) {
    return new ApiProblem({
      status: 409, code: 'CHAT_REQUEST_PENDING', title: 'Chat request pending',
      detail: 'A chat request between these members is waiting for a decision.',
      resource: { kind: 'CHAT_REQUEST', id: live.id },
    });
  }
  if (live.decision === 'ACCEPT' && live.directConversation) {
    return new ApiProblem({
      status: 409, code: 'DIRECT_CONVERSATION_EXISTS', title: 'Direct conversation exists',
      detail: 'These members already have a direct conversation.',
      resource: { kind: 'CONVERSATION', id: live.directConversation.conversationId },
    });
  }
  return chatUnavailable();
}

@Injectable()
export class ChatRequestsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  async send(
    userId: string, key: unknown, dto: SendChatRequestDto, requestHash: string,
  ): Promise<{ status: 200 | 201; body: ChatRequest }> {
    if (dto.recipientId.toLowerCase() === userId.toLowerCase()) {
      throw new ApiProblem({
        status: 422, code: 'VALIDATION_FAILED', title: 'Validation failed', detail: 'Check the supplied fields.',
        errors: [{ field: 'recipientId', message: 'Choose another member as the recipient.' }],
      });
    }
    try {
      return await this.idempotency.execute({
        userId, method: 'POST', path: '/v1/chat-requests', key, requestHash,
        resultKind: 'CHAT_REQUEST',
        write: async (tx) => {
          const recipient = await tx.userProfile.findUnique({
            where: { userId: dto.recipientId },
            select: { userId: true },
          });
          if (!recipient) throw notFound();
          if (dto.recruitmentPostId) {
            const post = await tx.recruitmentPost.findUnique({
              where: { id: dto.recruitmentPostId },
              select: { id: true },
            });
            if (!post) throw notFound();
          }

          const conflict = await pairConflict(tx, userId, dto.recipientId);
          if (conflict) throw conflict;
          const cooldown = await tx.chatRequest.findFirst({
            where: {
              senderId: userId, recipientId: dto.recipientId, decision: 'IGNORE',
              decidedAt: { gt: new Date(Date.now() - ignoreCooldownMs) },
            },
            select: { id: true },
          });
          if (cooldown) throw chatUnavailable();

          const row = await tx.chatRequest.create({
            data: {
              senderId: userId, recipientId: dto.recipientId,
              recruitmentPostId: dto.recruitmentPostId ?? null, openingText: dto.text,
            },
            include: chatRequestInclude,
          });
          await recordNotifications(tx, [{
            recipientId: dto.recipientId, actorId: userId, type: 'CHAT_REQUEST_RECEIVED', chatRequestId: row.id,
          }]);
          return { id: row.id, body: toChatRequest(row) };
        },
        replay: async (tx, id) => {
          const row = await tx.chatRequest.findFirst({ where: { id, senderId: userId }, include: chatRequestInclude });
          if (!row) throw notFound();
          return toChatRequest(row);
        },
      });
    } catch (error) {
      // Hai người gửi cho nhau cùng lúc: unique `chat_request_one_open_per_pair` chặn yêu cầu thứ hai.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const conflict = await pairConflict(this.database, userId, dto.recipientId);
        if (conflict) throw conflict;
      }
      throw error;
    }
  }

  async get(userId: string, id: string): Promise<ChatRequest> {
    const row = await this.database.chatRequest.findFirst({
      where: { id, OR: [{ senderId: userId }, { recipientId: userId }] },
      include: chatRequestInclude,
    });
    if (!row) throw notFound();
    return toChatRequest(row);
  }

  async markRead(userId: string, id: string): Promise<void> {
    await this.database.$transaction(async (tx) => {
      const request = await tx.chatRequest.findFirst({ where: { id, recipientId: userId }, select: { id: true } });
      if (!request) throw notFound();
      await tx.$executeRaw`
        UPDATE notification SET read_at = GREATEST(now(), created_at)
        WHERE recipient_id = ${userId}::uuid AND chat_request_id = ${id}::uuid
          AND type = 'CHAT_REQUEST_RECEIVED' AND read_at IS NULL`;
    });
  }

  /**
   * Người nhận chấp nhận, bỏ qua hoặc chặn. UPDATE có điều kiện `decision IS NULL` giữ khóa dòng nên hai lần bấm
   * đồng thời được xếp hàng: lần sau đọc kết quả đã ghi, cùng quyết định trả 200, khác quyết định trả 409.
   */
  async decide(userId: string, id: string, decision: ChatRequestDecision): Promise<ChatRequest> {
    return this.database.$transaction(async (tx) => {
      const request = await tx.chatRequest.findFirst({
        where: { id, OR: [{ senderId: userId }, { recipientId: userId }] },
        select: { senderId: true, recipientId: true, openingText: true },
      });
      if (!request) throw notFound();
      if (request.recipientId !== userId) {
        throw new ApiProblem({
          status: 403, code: 'FORBIDDEN', title: 'Forbidden', detail: 'Only the recipient can decide on this chat request.',
        });
      }

      const decidedAt = new Date();
      const { count } = await tx.chatRequest.updateMany({ where: { id, decision: null }, data: { decision, decidedAt } });
      if (count === 0) {
        const current = await tx.chatRequest.findUniqueOrThrow({ where: { id }, include: chatRequestInclude });
        if (current.decision !== decision) {
          throw new ApiProblem({
            status: 409, code: 'CHAT_REQUEST_NOT_PENDING', title: 'Chat request already decided',
            detail: 'Reload the chat request to see the recorded decision.',
            resource: { kind: 'CHAT_REQUEST', id },
          });
        }
        return toChatRequest(current);
      }

      if (decision === 'ACCEPT') {
        const conversation = await tx.conversation.create({ data: { kind: 'DIRECT', createdAt: decidedAt } });
        await tx.directConversation.create({ data: { conversationId: conversation.id, requestId: id } });
        // Lời mở đầu đã có thông báo CHAT_REQUEST_RECEIVED, nên không tạo MESSAGE_RECEIVED cho bản sao này.
        await tx.message.create({
          data: {
            conversationId: conversation.id, senderId: request.senderId, text: request.openingText,
            openingRequestId: id, createdAt: decidedAt,
          },
        });
      }
      return toChatRequest(await tx.chatRequest.findUniqueOrThrow({ where: { id }, include: chatRequestInclude }));
    });
  }

  async list(userId: string, query: ListChatRequestsQuery): Promise<ChatRequestPage> {
    const direction = query.direction ?? 'RECEIVED';
    const status = query.status ?? null;
    const page = createCursorPage(query, { list: 'chat-requests', userId, filters: { direction, status } }, position);
    const after = page.after;
    const decision: Prisma.ChatRequestWhereInput = status === null ? {}
      : status === 'PENDING' ? { decision: null }
        : status === 'ACCEPTED' ? { decision: 'ACCEPT' }
          : { decision: { in: ['IGNORE', 'BLOCK'] } };

    const rows = await this.database.chatRequest.findMany({
      where: {
        ...(direction === 'SENT' ? { senderId: userId } : { recipientId: userId }),
        ...decision,
        ...(after ? {
          OR: [
            { createdAt: { lt: new Date(after.createdAt) } },
            { createdAt: new Date(after.createdAt), id: { lt: after.id } },
          ],
        } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.take,
      include: chatRequestInclude,
    });
    const { items, nextCursor } = page.finish(rows, (row) => ({ createdAt: row.createdAt.toISOString(), id: row.id }));
    return { items: items.map(toChatRequest), nextCursor };
  }
}
