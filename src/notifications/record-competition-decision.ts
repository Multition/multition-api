import type { Prisma } from '../generated/prisma/client.js';
import { recordNotifications } from './record-notifications.js';

export type CompetitionDecisionType = 'COMPETITION_VERIFIED' | 'COMPETITION_REJECTED' | 'COMPETITION_MERGED';

/**
 * Thông báo quyết định xác minh, từ chối hoặc gộp cuộc thi cho trưởng đội hiện tại của từng đội liên quan,
 * trỏ tới bài gần nhất của đội tại thời điểm xử lý (MVP-CONTRACT, "Chat và thông báo").
 *
 * Gọi trong giao dịch xác minh/từ chối/gộp, sau khi đã đóng bài và đơn của quyết định đó.
 * Đội chưa có bài hoặc không có trưởng đội hiệu lực được bỏ qua, vì thông báo loại này cần `recruitmentPostId`.
 * Gọi lại cho cùng quyết định không tạo bản trùng. Trả số thông báo đã ghi.
 */
export async function recordCompetitionDecisionNotifications(
  tx: Prisma.TransactionClient,
  input: { teamIds: string[]; type: CompetitionDecisionType; actorId: string | null },
): Promise<number> {
  if (input.teamIds.length === 0) return 0;
  const teams = await tx.team.findMany({
    where: { id: { in: input.teamIds } },
    select: {
      memberships: { where: { role: 'CAPTAIN', endedAt: null }, select: { userId: true }, take: 1 },
      posts: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true }, take: 1 },
    },
  });
  const items = teams.flatMap(({ memberships: [captain], posts: [post] }) =>
    captain && post
      ? [{ recipientId: captain.userId, actorId: input.actorId, type: input.type, recruitmentPostId: post.id }]
      : []);
  return recordNotifications(tx, items);
}
