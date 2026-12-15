import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';

export type UserSummary = components['schemas']['UserSummary'];
export type ChatRequest = components['schemas']['ChatRequest'];
export type ChatRequestPage = components['schemas']['ChatRequestPage'];

const userSummarySelect = { userId: true, displayName: true, avatarUrl: true } as const;

export function toUserSummary(profile: { userId: string; displayName: string; avatarUrl: string | null }): UserSummary {
  return { id: profile.userId, displayName: profile.displayName, avatarUrl: profile.avatarUrl };
}

export const chatRequestInclude = {
  sender: { select: userSummarySelect },
  recipient: { select: userSummarySelect },
  directConversation: { select: { conversationId: true } },
} as const satisfies Prisma.ChatRequestInclude;

export type ChatRequestRow = Prisma.ChatRequestGetPayload<{ include: typeof chatRequestInclude }>;

export function toChatRequest(row: ChatRequestRow): ChatRequest {
  return {
    id: row.id,
    sender: toUserSummary(row.sender),
    recipient: toUserSummary(row.recipient),
    text: row.openingText,
    recruitmentPostId: row.recruitmentPostId,
    status: row.decision === null ? 'PENDING' : row.decision === 'ACCEPT' ? 'ACCEPTED' : 'CLOSED',
    conversationId: row.directConversation?.conversationId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
