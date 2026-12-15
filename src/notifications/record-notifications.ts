import type { Prisma } from '../generated/prisma/client.js';
import type { NotificationType } from '../generated/prisma/enums.js';

/** Một sự kiện cần thông báo. Mỗi loại có đúng một nguồn, khớp CHECK `notification_source_matches_type`. */
export type NotificationInput = {
  recipientId: string;
  actorId: string | null;
  type: NotificationType;
} & (
  | { chatRequestId: string }
  | { messageId: string }
  | { applicationId: string }
  | { recruitmentPostId: string }
);

/**
 * Ghi thông báo trong giao dịch nghiệp vụ đang chạy. Gọi lại cho cùng sự kiện không tạo bản trùng
 * (unique `notification_one_per_event`), nên retry và hai thao tác đồng thời ghi tối đa một lần.
 * Bỏ qua thông báo gửi cho chính người thực hiện hành động. Trả số dòng đã ghi.
 */
export async function recordNotifications(tx: Prisma.TransactionClient, items: NotificationInput[]): Promise<number> {
  const data = items.filter((item) => item.recipientId !== item.actorId);
  if (data.length === 0) return 0;
  const { count } = await tx.notification.createMany({ data, skipDuplicates: true });
  return count;
}
