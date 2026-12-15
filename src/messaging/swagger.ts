import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';

import { problemSchema } from '../http/problem.schema.js';

const problemDescriptions: Record<number, string> = {
  400: 'Malformed request, path ID, cursor or missing Idempotency-Key.',
  401: 'A valid Supabase access token is required.',
  403: 'Complete the profile, or the caller cannot perform this action.',
  404: 'The resource does not exist or is not accessible to the caller.',
  409: 'The current state conflicts with the operation, or the retry key was used differently.',
  422: 'Field validation failed.',
};

/** Response Problem Details cho các status đã nêu, cộng 401 và default chung của API. */
export function ApiProblems(...statuses: number[]) {
  const problem = (status: number | 'default', description: string) => ApiResponse({
    status, description, content: { 'application/problem+json': { schema: problemSchema } },
  });
  return applyDecorators(
    ...[401, ...statuses].map((status) => problem(status, problemDescriptions[status] ?? 'Request failed.')),
    problem('default', 'Unexpected server or dependency error.'),
  );
}

export function ApiIdempotencyKey() {
  return ApiHeader({
    name: 'Idempotency-Key', required: true, schema: { type: 'string', format: 'uuid' },
    description: 'UUID per user intent. Retry with the same key and payload for 24 hours.',
  });
}

/** 201 khi tạo mới, 200 khi gửi lại cùng key và payload. */
export function ApiCreatedOrReplayed(description: string) {
  return applyDecorators(
    ApiResponse({ status: 201, description }),
    ApiResponse({ status: 200, description: 'Earlier successful request replayed with its current state.' }),
  );
}

/*
 * Khai báo tham số tường minh: `npm run contracts:generate` chạy bằng tsx, không có decorator metadata,
 * nên Swagger không tự suy ra tham số từ @Param/@Query khi xuất openapi.json.
 */
export function ApiUuidPath(name: string) {
  return ApiParam({ name, required: true, schema: { type: 'string', format: 'uuid' } });
}

export function ApiPageQuery() {
  return applyDecorators(
    ApiQuery({
      name: 'cursor', required: false, schema: { type: 'string', minLength: 1, maxLength: 2048 },
      description: 'Opaque nextCursor from a previous page of the same query.',
    }),
    ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }),
  );
}

export function ApiEnumQuery(name: string, values: readonly string[], defaultValue?: string) {
  return ApiQuery({ name, required: false, schema: { type: 'string', enum: [...values], default: defaultValue } });
}

const messageText = {
  type: 'string', minLength: 1, maxLength: 2000,
  description: 'Plain text, trimmed before validation. Whitespace-only text is invalid.',
} as const;

/*
 * Example lấy từ seed demo (prisma/SEED.md) để "Try it out" trên Swagger chạy được ngay với dữ liệu local:
 * Khánh (a1…007) là trưởng đội Lá Xanh, bài b1…004 đang mở. test/app.test.ts kiểm tra các ID này khớp DEMO_IDS.
 */
export const sendChatRequestBody = {
  type: 'object', additionalProperties: false, required: ['recipientId', 'text'],
  properties: {
    recipientId: { type: 'string', format: 'uuid' },
    text: messageText,
    recruitmentPostId: { type: 'string', format: 'uuid', description: 'Optional post context.' },
  },
  example: {
    recipientId: 'a1000000-0000-4000-8000-000000000007',
    text: 'Chào bạn, mình muốn hỏi thêm về vai trò thiết kế của đội.',
    recruitmentPostId: 'b1000000-0000-4000-8000-000000000004',
  },
} as const;

export const chatRequestDecisionBody = {
  type: 'object', additionalProperties: false, required: ['decision'],
  properties: { decision: { type: 'string', enum: ['ACCEPT', 'IGNORE', 'BLOCK'] } },
  example: { decision: 'ACCEPT' },
} as const;

export const sendMessageBody = {
  type: 'object', additionalProperties: false, required: ['text'], properties: { text: messageText },
  example: { text: 'Tối nay mình gửi bản prototype để cả đội xem nhé.' },
} as const;

export function ApiJsonBody(schema: Record<string, unknown>) {
  return ApiBody({ required: true, schema });
}
