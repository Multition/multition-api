import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DatabaseService } from '../database.service.js';
import { createCursorPage } from '../http/cursor-page.js';
import { notFound } from './chat-requests.service.js';
import { findAccessibleConversation, listAccessibleConversations, toConversation } from './conversation-access.js';
import type { ListConversationsQuery } from './dto.js';
import type { Conversation, ConversationPage } from './mappers.js';

const conversationPosition = z.object({ activityAt: z.iso.datetime(), id: z.uuid() });

@Injectable()
export class ConversationsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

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
}
