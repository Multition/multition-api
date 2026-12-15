import { createHash } from 'node:crypto';
import { z } from 'zod';

import { canonicalJson, type JsonValue } from '../lib/canonical-json.js';
import { ApiProblem } from './api-problem.js';

const maxCursorLength = 2048;
const limitSchema = z.number().int().min(1).max(50);
const envelopeSchema = z.strictObject({ version: z.literal(1), scope: z.string(), position: z.unknown() });

type PageQuery = { cursor?: unknown; limit?: unknown };
type CursorScope = {
  list: string;
  userId: string;
  filters?: Record<string, string | number | boolean | null | undefined>;
};

function invalidCursor() {
  return new ApiProblem({
    status: 400, code: 'INVALID_CURSOR', title: 'Invalid cursor',
    detail: 'Reload the first page for the current query.',
  });
}

function readLimit(value: unknown) {
  if (value === undefined) return 20;
  const input = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  const parsed = limitSchema.safeParse(input);
  if (!parsed.success) {
    throw new ApiProblem({
      status: 422, code: 'VALIDATION_FAILED', title: 'Validation failed',
      detail: 'Check the supplied fields.',
      errors: [{ field: 'limit', message: 'Limit must be an integer from 1 to 50.' }],
    });
  }
  return parsed.data;
}

function readPosition<T>(cursor: unknown, scope: string, schema: z.ZodType<T>): T | undefined {
  if (cursor === undefined) return undefined;
  if (typeof cursor !== 'string' || cursor.length > maxCursorLength || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw invalidCursor();
  }

  const bytes = Buffer.from(cursor, 'base64url');
  if (bytes.toString('base64url') !== cursor) throw invalidCursor();
  let decoded: unknown;
  try {
    decoded = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  const envelope = envelopeSchema.safeParse(decoded);
  if (!envelope.success || envelope.data.scope !== scope) throw invalidCursor();
  const position = schema.safeParse(envelope.data.position);
  if (!position.success) throw invalidCursor();
  return position.data;
}

export function createCursorPage<TPosition extends JsonValue>(
  query: PageQuery, scope: CursorScope, positionSchema: z.ZodType<TPosition>,
) {
  const limit = readLimit(query.limit);
  const scopeHash = createHash('sha256').update(canonicalJson({ ...scope, limit })).digest('base64url');
  const after = readPosition(query.cursor, scopeHash, positionSchema);

  return {
    after,
    take: limit + 1,
    finish<TItem>(rows: TItem[], getPosition: (row: TItem) => TPosition) {
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      if (rows.length <= limit || last === undefined) return { items, nextCursor: null };

      const position = positionSchema.parse(getPosition(last));
      const envelope = JSON.stringify({ version: 1, scope: scopeHash, position });
      const nextCursor = Buffer.from(envelope).toString('base64url');
      if (nextCursor.length > maxCursorLength) throw new Error('Cursor position exceeds the maximum encoded length');
      return { items, nextCursor };
    },
  };
}
