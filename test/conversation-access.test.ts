import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { findAccessibleConversation, listAccessibleConversations } from '../src/messaging/conversation-access.js';

const url = process.env.DATABASE_URL;

describe.runIf(Boolean(url))('conversation access queries', () => {
  let prisma: PrismaClient<'query'>;
  const queries: string[] = [];

  beforeAll(() => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }), log: [{ emit: 'event', level: 'query' }] });
    prisma.$on('query', (event) => queries.push(event.query));
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  /** Câu đọc tin theo hội thoại phải có LIMIT: không nạp cả lịch sử chat để lấy tin cuối. Đọc theo khóa chính thì được. */
  function messageReadsWithoutLimit() {
    return queries.filter((sql) => /FROM "public"\."message" WHERE "public"\."message"\."conversation_id"/.test(sql)
      && !/\bLIMIT\b/i.test(sql));
  }

  it('reads only the latest message when opening a conversation', async () => {
    queries.length = 0;
    const access = await findAccessibleConversation(prisma, ID.conversations.novaTeam, ID.users.binh);
    expect(access?.lastMessage?.id).toBe(ID.messages.novaDungData);
    expect(messageReadsWithoutLimit()).toEqual([]);
  });

  it('reads only the latest messages when listing conversations', async () => {
    queries.length = 0;
    const rows = await listAccessibleConversations(prisma, ID.users.binh, { kind: null, take: 21 });
    expect(rows.find((row) => row.access.id === ID.conversations.linhBinhDirect)?.access.lastMessage?.id)
      .toBe(ID.messages.linhBinhReply);
    expect(messageReadsWithoutLimit()).toEqual([]);
  });
});
