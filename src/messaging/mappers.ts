import type { components } from '../../openapi/generated/mvp-v1.js';
import type { Prisma } from '../generated/prisma/client.js';

export type UserSummary = components['schemas']['UserSummary'];
export type ChatRequest = components['schemas']['ChatRequest'];
export type ChatRequestPage = components['schemas']['ChatRequestPage'];
export type Conversation = components['schemas']['Conversation'];
export type ConversationPage = components['schemas']['ConversationPage'];
export type Message = components['schemas']['Message'];
export type MessagePage = components['schemas']['MessagePage'];

export const userSummarySelect = { userId: true, displayName: true, avatarUrl: true } as const;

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

export const messageInclude = { sender: { select: userSummarySelect } } as const satisfies Prisma.MessageInclude;
export type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

export function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    sender: toUserSummary(row.sender),
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}
