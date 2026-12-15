/**
 * Kiểm tra bảng chat, thông báo và idempotency trên PostgreSQL đã chạy migration.
 * Chạy khi có DATABASE_URL. Các ca vi phạm ràng buộc chạy trong giao dịch và luôn ROLLBACK.
 */
import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { DEMO_SEED_LOCK, seedDemoData } from '../prisma/demo-seed.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { createCursorPage } from '../src/http/cursor-page.js';

const url = process.env.DATABASE_URL;
const uuid = (n: number) => `99999999-0000-4000-8000-${String(200 + n).padStart(12, '0')}`;

describe.runIf(Boolean(url))('chat, notification and idempotency schema', () => {
  let prisma: PrismaClient;
  let db: pg.Client;

  /** Chạy các câu lệnh trong giao dịch rồi rollback; trả SQLSTATE của lỗi đầu tiên (hoặc null). */
  async function sqlState(...statements: string[]): Promise<string | null> {
    await db.query('BEGIN');
    try {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [DEMO_SEED_LOCK]);
      for (const sql of statements) await db.query(sql);
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? 'unknown';
    } finally {
      await db.query('ROLLBACK');
    }
  }

  const request = (n: number, sender: string, recipient: string, extra = '') =>
    `INSERT INTO chat_request (request_id, sender_id, recipient_id, opening_text${extra ? ', decision, decided_at' : ''})
     VALUES ('${uuid(n)}', '${sender}', '${recipient}', 'Xin chào'${extra})`;

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
    db = new pg.Client({ connectionString: url });
    await db.connect();
    await seedDemoData(prisma);
  });

  afterAll(async () => {
    await db?.end();
    await prisma?.$disconnect();
  });

  describe('seed', () => {
    it('gives every demo team exactly one team conversation', async () => {
      const teams = await prisma.team.findMany({ include: { conversation: { include: { conversation: true } } } });
      for (const team of teams) {
        expect(team.conversation?.conversation.kind, team.name).toBe('TEAM');
      }
    });

    it('opens the direct conversation from the accepted request with one copy of the opening text', async () => {
      const direct = await prisma.directConversation.findUniqueOrThrow({
        where: { conversationId: ID.conversations.linhBinhDirect },
        include: { request: { include: { openingMessage: true } } },
      });
      expect(direct.request.decision).toBe('ACCEPT');
      expect(direct.request.openingMessage?.text).toBe(direct.request.openingText);
      expect(direct.request.openingMessage?.conversationId).toBe(ID.conversations.linhBinhDirect);
    });

    it('keeps messages of a member who left the team', async () => {
      const message = await prisma.message.findUniqueOrThrow({ where: { id: ID.messages.bitwiseDatLeaving } });
      const membership = await prisma.teamMembership.findUniqueOrThrow({ where: { id: ID.memberships.bitwiseDatEnded } });
      expect(message.conversationId).toBe(ID.conversations.bitwiseTeam);
      expect(membership.endedAt).not.toBeNull();
    });

    it('pages messages newest first and counts unread notifications', async () => {
      const conversationId = ID.conversations.novaTeam;
      const scope = { list: 'conversation-messages', userId: ID.users.binh, filters: { conversationId } };
      const position = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

      async function getPage(cursor?: string | null) {
        const page = createCursorPage({ limit: 1, cursor }, scope, position);
        const after = page.after;
        const earlier = after && new Date(after.createdAt);
        const rows = await prisma.message.findMany({
          where: {
            conversationId,
            OR: after && earlier ? [
              { createdAt: { lt: earlier } },
              { createdAt: earlier, id: { lt: after.id } },
            ] : undefined,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: page.take,
        });
        return page.finish(rows, ({ createdAt, id }) => ({ createdAt: createdAt.toISOString(), id }));
      }

      const first = await getPage();
      expect(first.nextCursor).toEqual(expect.any(String));
      const second = await getPage(first.nextCursor);
      expect([...first.items, ...second.items].map((m) => m.id))
        .toEqual([ID.messages.novaDungData, ID.messages.novaChiBackend]);
      expect(await prisma.notification.count({ where: { recipientId: ID.users.binh, readAt: null } })).toBe(1);
      expect(await prisma.notification.count({ where: { recipientId: ID.users.linh, readAt: null } })).toBe(1);
    });
  });

  describe('chat request constraints', () => {
    it('rejects a request to oneself', async () => {
      expect(await sqlState(request(1, ID.users.an, ID.users.an))).toBe('23514');
    });

    it('allows one pending request per pair in either direction', async () => {
      // Hà → An đang chờ; An → Hà phải bị chặn.
      expect(await sqlState(request(2, ID.users.an, ID.users.ha))).toBe('23505');
    });

    it('blocks a new request once the pair has a direct conversation', async () => {
      expect(await sqlState(request(3, ID.users.binh, ID.users.linh))).toBe('23505');
    });

    it('blocks new requests in both directions after BLOCK', async () => {
      expect(await sqlState(request(4, ID.users.phuong, ID.users.minh))).toBe('23505');
      expect(await sqlState(request(5, ID.users.minh, ID.users.phuong))).toBe('23505');
    });

    it('allows a new request after IGNORE (the 24-hour wait is checked by the service)', async () => {
      expect(await sqlState(request(6, ID.users.son, ID.users.giang))).toBeNull();
    });

    it('keeps decision and decidedAt together and rejects blank opening text', async () => {
      expect(
        await sqlState(`UPDATE chat_request SET decision = 'ACCEPT' WHERE request_id = '${ID.chatRequests.haToAnPending}'`),
      ).toBe('23514');
      expect(
        await sqlState(`INSERT INTO chat_request (request_id, sender_id, recipient_id, opening_text)
                        VALUES ('${uuid(7)}', '${ID.users.khanh}', '${ID.users.son}', '   ')`),
      ).toBe('23514');
    });
  });

  describe('conversation constraints', () => {
    it('allows one team conversation per team', async () => {
      expect(
        await sqlState(
          `INSERT INTO conversation (conversation_id, kind) VALUES ('${uuid(10)}', 'TEAM')`,
          `INSERT INTO team_conversation (conversation_id, team_id) VALUES ('${uuid(10)}', '${ID.teams.nova}')`,
        ),
      ).toBe('23505');
    });

    it('keeps subtypes disjoint: a TEAM conversation cannot be a direct conversation', async () => {
      const team = `INSERT INTO conversation (conversation_id, kind) VALUES ('${uuid(11)}', 'TEAM')`;
      const accepted = request(12, ID.users.khanh, ID.users.son, `, 'ACCEPT', now()`);
      expect(
        await sqlState(team, accepted, `INSERT INTO direct_conversation (conversation_id, request_id) VALUES ('${uuid(11)}', '${uuid(12)}')`),
      ).toBe('23503');
      expect(
        await sqlState(
          team,
          accepted,
          `INSERT INTO direct_conversation (conversation_id, kind, request_id) VALUES ('${uuid(11)}', 'TEAM', '${uuid(12)}')`,
        ),
      ).toBe('23514');
    });

    it('opens at most one direct conversation per request', async () => {
      expect(
        await sqlState(
          `INSERT INTO conversation (conversation_id, kind) VALUES ('${uuid(13)}', 'DIRECT')`,
          `INSERT INTO direct_conversation (conversation_id, request_id) VALUES ('${uuid(13)}', '${ID.chatRequests.linhToBinhAccepted}')`,
        ),
      ).toBe('23505');
    });

    it('copies the opening text at most once and rejects blank messages', async () => {
      expect(
        await sqlState(`INSERT INTO message (message_id, conversation_id, sender_id, text, opening_request_id)
                        VALUES ('${uuid(14)}', '${ID.conversations.linhBinhDirect}', '${ID.users.linh}', 'Lặp',
                                '${ID.chatRequests.linhToBinhAccepted}')`),
      ).toBe('23505');
      expect(
        await sqlState(`INSERT INTO message (message_id, conversation_id, sender_id, text)
                        VALUES ('${uuid(15)}', '${ID.conversations.novaTeam}', '${ID.users.binh}', '  ')`),
      ).toBe('23514');
    });
  });

  describe('notification constraints', () => {
    const notify = (n: number, type: string, column: string, source: string, recipient: string = ID.users.chi) =>
      `INSERT INTO notification (notification_id, recipient_id, type, ${column})
       VALUES ('${uuid(n)}', '${recipient}', '${type}', '${source}')`;

    it('requires exactly one source matching the type', async () => {
      expect(await sqlState(notify(20, 'APPLICATION_ACCEPTED', 'chat_request_id', ID.chatRequests.haToAnPending))).toBe(
        '23514',
      );
      expect(
        await sqlState(`INSERT INTO notification (notification_id, recipient_id, type, application_id, message_id)
                        VALUES ('${uuid(21)}', '${ID.users.chi}', 'APPLICATION_ACCEPTED',
                                '${ID.applications.chiToNovaBackendAccepted}', '${ID.messages.novaChiBackend}')`),
      ).toBe('23514');
      expect(await sqlState(`INSERT INTO notification (notification_id, recipient_id, type)
                             VALUES ('${uuid(22)}', '${ID.users.chi}', 'MESSAGE_RECEIVED')`)).toBe('23514');
    });

    it('records one notification per recipient, type and source', async () => {
      // Chi đã có APPLICATION_ACCEPTED cho đơn của mình.
      expect(
        await sqlState(notify(23, 'APPLICATION_ACCEPTED', 'application_id', ID.applications.chiToNovaBackendAccepted)),
      ).toBe('23505');
      // Ghi lặp bằng ON CONFLICT DO NOTHING không lỗi và không thêm dòng.
      await db.query('BEGIN');
      try {
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [DEMO_SEED_LOCK]);
        const result = await db.query(
          `${notify(24, 'APPLICATION_ACCEPTED', 'application_id', ID.applications.chiToNovaBackendAccepted)} ON CONFLICT DO NOTHING`,
        );
        expect(result.rowCount).toBe(0);
      } finally {
        await db.query('ROLLBACK');
      }
      // Hai tin nhắn khác nhau là hai sự kiện riêng.
      expect(
        await sqlState(notify(25, 'MESSAGE_RECEIVED', 'message_id', ID.messages.novaDungData, ID.users.binh)),
      ).toBeNull();
    });

    it('rejects readAt before createdAt', async () => {
      expect(
        await sqlState(`UPDATE notification SET read_at = created_at - interval '1 minute'
                        WHERE notification_id = '${ID.notifications.binhAnSubmitted}'`),
      ).toBe('23514');
    });
  });

  describe('idempotency record constraints', () => {
    const record = (method = 'POST', expires = "now() + interval '24 hours'") =>
      `INSERT INTO idempotency_record (user_id, method, request_path, idempotency_key, request_hash, result_kind, result_id, expires_at)
       VALUES ('${ID.users.an}', '${method}', '/v1/conversations/${ID.conversations.novaTeam}/messages', '${uuid(30)}',
               'sha256:abc', 'MESSAGE', '${uuid(31)}', ${expires})`;

    it('stores one result per user, method, path and key', async () => {
      expect(await sqlState(record(), record())).toBe('23505');
    });

    it('accepts only write methods and an expiry after creation', async () => {
      expect(await sqlState(record('GET'))).toBe('23514');
      expect(await sqlState(record('POST', 'now()'))).toBe('23514');
    });
  });
});
