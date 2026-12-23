import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';

import { HasCodePointLength } from '../http/code-point-length.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** `cursor` và `limit` được `createCursorPage` kiểm tra; khai báo ở đây để whitelist không chặn. */
export class PageQuery {
  @IsOptional()
  cursor?: unknown;

  @IsOptional()
  limit?: unknown;
}

export class SendChatRequestDto {
  @IsUUID()
  recipientId!: string;

  @Transform(trim)
  @IsString()
  @HasCodePointLength(1, 2000)
  text!: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  recruitmentPostId?: string;
}

export const chatRequestDirections = ['RECEIVED', 'SENT'] as const;
export const chatRequestStatuses = ['PENDING', 'ACCEPTED', 'CLOSED'] as const;

export class ListChatRequestsQuery extends PageQuery {
  @IsOptional()
  @IsIn(chatRequestDirections)
  direction?: (typeof chatRequestDirections)[number];

  @IsOptional()
  @IsIn(chatRequestStatuses)
  status?: (typeof chatRequestStatuses)[number];
}

export const chatRequestDecisions = ['ACCEPT', 'IGNORE', 'BLOCK'] as const;
export type ChatRequestDecision = (typeof chatRequestDecisions)[number];

export class ChatRequestDecisionDto {
  @IsIn(chatRequestDecisions)
  decision!: ChatRequestDecision;
}

export const conversationKinds = ['DIRECT', 'TEAM'] as const;

export class ListConversationsQuery extends PageQuery {
  @IsOptional()
  @IsIn(conversationKinds)
  kind?: (typeof conversationKinds)[number];
}

export class SendMessageDto {
  @Transform(trim)
  @IsString()
  @HasCodePointLength(1, 2000)
  text!: string;
}

export class MarkConversationReadDto {
  @IsUUID()
  messageId!: string;
}
