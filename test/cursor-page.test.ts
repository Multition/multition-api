import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createCursorPage } from '../src/http/cursor-page.js';

const scope = { list: 'competitions', userId: 'member-a', filters: { category: 'DESIGN', featured: true } };
const position = z.strictObject({ deadline: z.iso.datetime().nullable(), id: z.uuid() });
const firstId = 'a3567507-5d77-4dcb-8aa9-d41ed8f72b90';
const secondId = '53cc7940-b7d0-4dc4-ae2d-d4bf1868c20b';
const rows = [
  { id: firstId, deadline: '2027-01-05T12:00:00.000Z' },
  { id: secondId, deadline: null },
];

describe('cursor pagination', () => {
  it('uses a stable position, reads an extra row, and returns null on the last page', () => {
    const first = createCursorPage({ limit: '1' }, scope, position);
    expect(first.take).toBe(2);
    expect(first.after).toBeUndefined();
    const page = first.finish(rows, (row) => row);
    expect(page).toEqual({ items: [rows[0]], nextCursor: expect.any(String) });

    const reorderedScope = { ...scope, filters: { featured: true, category: 'DESIGN' } };
    const next = createCursorPage({ cursor: page.nextCursor, limit: 1 }, reorderedScope, position);
    expect(next.after).toEqual(rows[0]);
    expect(next.finish(rows.slice(1), (row) => row)).toEqual({ items: [rows[1]], nextCursor: null });
  });

  it('uses the default size and returns an empty page without a cursor', () => {
    const page = createCursorPage({}, scope, position);
    expect(page.take).toBe(21);
    expect(page.finish(rows.slice(0, 0), (row) => row)).toEqual({ items: [], nextCursor: null });
  });

  it('rejects cursors from another endpoint, account, query, or page size', () => {
    const cursor = createCursorPage({ limit: 1 }, scope, position).finish(rows, (row) => row).nextCursor;
    const otherScopes = [
      { ...scope, list: 'recruitment-posts' },
      { ...scope, userId: 'member-b' },
      { ...scope, filters: { ...scope.filters, category: 'BUSINESS' } },
    ];
    for (const other of otherScopes) {
      expect(() => createCursorPage({ cursor, limit: 1 }, other, position))
        .toThrow(expect.objectContaining({ problem: expect.objectContaining({ status: 400, code: 'INVALID_CURSOR' }) }));
    }
    expect(() => createCursorPage({ cursor, limit: 2 }, scope, position))
      .toThrow(expect.objectContaining({ problem: expect.objectContaining({ code: 'INVALID_CURSOR' }) }));
  });

  it.each(['', 'not*base64', 'a'.repeat(2049), 'e30', ['first', 'second']].map((cursor) => ({ cursor })))(
    'rejects a malformed cursor',
    ({ cursor }) => {
      expect(() => createCursorPage({ cursor }, scope, position))
        .toThrow(expect.objectContaining({ problem: expect.objectContaining({ status: 400, code: 'INVALID_CURSOR' }) }));
    },
  );

  it.each([0, '0', '51', '1e1', '2.5', '', ['5', '10']].map((limit) => ({ limit })))('rejects an invalid limit', ({ limit }) => {
    expect(() => createCursorPage({ limit }, scope, position))
      .toThrow(expect.objectContaining({ problem: expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }) }));
  });
});
