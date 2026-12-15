import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, ValidateBy, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Độ dài tính theo code point như `VARCHAR(n)` của PostgreSQL và `maxLength` của JSON Schema.
 * `@Length` của class-validator bỏ qua variation selector (U+FE0F trong ❤️), nên chuỗi quá cột vẫn lọt qua.
 */
export function HasCodePointLength(min: number, max: number) {
  return ValidateBy({
    name: 'hasCodePointLength',
    validator: {
      validate: (value: unknown) => typeof value === 'string' && [...value].length >= min && [...value].length <= max,
      defaultMessage: (args) => `${args?.property ?? "text"} must contain ${min} to ${max} characters.`,
    },
  });
}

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
