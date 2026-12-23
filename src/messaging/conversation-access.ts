import { Prisma } from '../generated/prisma/client.js';
import {
  messageInclude, toMessage, toUserSummary, userSummarySelect,
  type Conversation, type Message, type UserSummary,
} from './mappers.js';

type Tx = Prisma.TransactionClient;

const conversationBaseInclude = {
  direct: {
    select: {
      request: {
        select: {
          decision: true, senderId: true, recipientId: true,
          sender: { select: userSummarySelect }, recipient: { select: userSummarySelect },
        },
      },
    },
  },
  team: { select: { team: { select: { id: true, name: true } } } },
} as const satisfies Prisma.ConversationInclude;

/** Một hội thoại kèm tin cuối. Chỉ dùng cho một dòng: với nhiều dòng, Prisma bỏ LIMIT của `take` lồng nhau. */
const conversationInclude = {
  ...conversationBaseInclude,
  messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, include: messageInclude },
} as const satisfies Prisma.ConversationInclude;

type ConversationRow = Prisma.ConversationGetPayload<{ include: typeof conversationBaseInclude }>;

export type ConversationAccess = {
  id: string;
  kind: 'DIRECT' | 'TEAM';
  createdAt: Date;
  peer: UserSummary | null;
  team: { id: string; name: string } | null;
  /** Những người đang có quyền đọc: hai người của chat 1–1, hoặc đội hình hiện tại. */
  readerIds: string[];
  lastMessage: Message | null;
};

async function toAccess(
  tx: Tx, row: ConversationRow, userId: string, lock: boolean, lastMessage: Message | null,
): Promise<ConversationAccess | null> {
  if (row.kind === 'DIRECT') {
    const request = row.direct?.request;
    if (!request || request.decision !== 'ACCEPT') return null;
    if (userId !== request.senderId && userId !== request.recipientId) return null;
    return {
      id: row.id, kind: 'DIRECT', createdAt: row.createdAt, team: null, lastMessage,
      peer: toUserSummary(userId === request.senderId ? request.recipient : request.sender),
      readerIds: [request.senderId, request.recipientId],
    };
  }

  const team = row.team?.team;
  if (!team) return null;
  if (lock) {
    // Khóa membership của người gọi để việc rời hoặc bị loại khỏi đội chờ thao tác ghi tin hoàn tất (và ngược lại).
    const locked = await tx.$queryRaw<{ found: number }[]>`
      SELECT 1 AS found FROM team_membership
      WHERE team_id = ${team.id}::uuid AND user_id = ${userId}::uuid AND ended_at IS NULL
      FOR SHARE`;
    if (locked.length === 0) return null;
  }
  const members = await tx.teamMembership.findMany({ where: { teamId: team.id, endedAt: null }, select: { userId: true } });
  const readerIds = members.map((member) => member.userId);
  if (!readerIds.includes(userId)) return null;
  return { id: row.id, kind: 'TEAM', createdAt: row.createdAt, peer: null, team, readerIds, lastMessage };
}

/**
 * Hội thoại người gọi đang có quyền: người gửi hoặc người nhận của yêu cầu đã chấp nhận (DIRECT),
 * hoặc thành viên đang hiệu lực của đội (TEAM). Không tồn tại hoặc không có quyền đều trả null để API trả 404.
 */
export async function findAccessibleConversation(
  tx: Tx, conversationId: string, userId: string, options: { lock?: boolean } = {},
): Promise<ConversationAccess | null> {
  const row = await tx.conversation.findUnique({ where: { id: conversationId }, include: conversationInclude });
  if (!row) return null;
  const last = row.messages[0];
  return toAccess(tx, row, userId, options.lock ?? false, last ? toMessage(last) : null);
}

export function toConversation(access: ConversationAccess): Conversation {
  return {
    id: access.id,
    kind: access.kind,
    team: access.team,
    peer: access.peer,
    lastMessage: access.lastMessage,
    updatedAt: access.lastMessage?.createdAt ?? access.createdAt.toISOString(),
  };
}

export function accessibleConversationRows(userId: string) {
  return Prisma.sql`
    SELECT c.conversation_id AS id, c.kind, c.created_at
    FROM conversation c
    JOIN direct_conversation dc ON dc.conversation_id = c.conversation_id
    JOIN chat_request r ON r.request_id = dc.request_id
    WHERE r.decision = 'ACCEPT' AND (r.sender_id = ${userId}::uuid OR r.recipient_id = ${userId}::uuid)
    UNION ALL
    SELECT c.conversation_id, c.kind, c.created_at
    FROM conversation c
    JOIN team_conversation tc ON tc.conversation_id = c.conversation_id
    JOIN team_membership m ON m.team_id = tc.team_id AND m.user_id = ${userId}::uuid AND m.ended_at IS NULL`;
}

/**
 * Một trang hội thoại người gọi đang có quyền, sắp theo hoạt động mới nhất (tin cuối, hoặc lúc tạo khi chưa có tin)
 * rồi theo ID, cả hai giảm dần. Keyset `(activity_at, id) < after` giữ trang ổn định khi có tin mới.
 */
export async function listAccessibleConversations(
  tx: Tx,
  userId: string,
  options: { kind: 'DIRECT' | 'TEAM' | null; after?: { activityAt: string; id: string }; take: number },
): Promise<{ access: ConversationAccess; activityAt: Date }[]> {
  const kind = options.kind ? Prisma.sql`AND x.kind = ${options.kind}::conversation_kind` : Prisma.empty;
  const after = options.after
    ? Prisma.sql`AND (x.activity_at, x.id) < (${options.after.activityAt}::timestamptz, ${options.after.id}::uuid)`
    : Prisma.empty;
  const rows = await tx.$queryRaw<{ id: string; activity_at: Date; last_message_id: string | null }[]>`
    SELECT x.id, x.activity_at, x.last_message_id FROM (
      SELECT a.id, a.kind, COALESCE(last.created_at, a.created_at) AS activity_at, last.message_id AS last_message_id
      FROM (${accessibleConversationRows(userId)}) a
      LEFT JOIN LATERAL (
        SELECT message_id, created_at FROM message WHERE conversation_id = a.id ORDER BY created_at DESC, message_id DESC LIMIT 1
      ) last ON true
    ) x
    WHERE true ${kind} ${after}
    ORDER BY x.activity_at DESC, x.id DESC
    LIMIT ${options.take}`;

  const loaded = await tx.conversation.findMany({ where: { id: { in: rows.map((row) => row.id) } }, include: conversationBaseInclude });
  const lastIds = rows.flatMap((row) => (row.last_message_id ? [row.last_message_id] : []));
  const lastMessages = await tx.message.findMany({ where: { id: { in: lastIds } }, include: messageInclude });
  const byId = new Map(loaded.map((row) => [row.id, row]));
  const messageById = new Map(lastMessages.map((message) => [message.id, toMessage(message)]));
  const result: { access: ConversationAccess; activityAt: Date }[] = [];
  for (const row of rows) {
    const conversation = byId.get(row.id);
    const lastMessage = row.last_message_id ? messageById.get(row.last_message_id) ?? null : null;
    const access = conversation && await toAccess(tx, conversation, userId, false, lastMessage);
    if (access) result.push({ access, activityAt: row.activity_at });
  }
  return result;
}
