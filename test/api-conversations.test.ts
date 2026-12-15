import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { startApi, type TestApi } from './helpers/api.js';

type ConversationItem = { id: string; kind: string; updatedAt: string };

describe.runIf(Boolean(process.env.DATABASE_URL))('conversations API (seed, read only)', () => {
  let api: TestApi;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    const options = url.searchParams.get('options');
    url.searchParams.set('options', [options, '-c timezone=Asia/Ho_Chi_Minh'].filter(Boolean).join(' '));
    vi.stubEnv('DATABASE_URL', url.href);
    api = await startApi({ seedDemo: true });
  }, 30_000);

  afterAll(async () => {
    await api?.close();
  });

  const list = (userId: string, query = '') => api.as(userId).get(`/v1/conversations${query}`);

  it('lists a direct chat with its peer and latest message', async () => {
    const response = await list(ID.users.linh);
    expect(response.status).toBe(200);
    const direct = response.body.items.find((item: ConversationItem) => item.id === ID.conversations.linhBinhDirect);
    expect(direct).toMatchObject({
      kind: 'DIRECT',
      team: null,
      peer: { id: ID.users.binh, displayName: expect.any(String) },
      lastMessage: {
        id: ID.messages.linhBinhReply, conversationId: ID.conversations.linhBinhDirect,
        sender: { id: ID.users.binh }, createdAt: '2026-12-10T02:05:00.000Z',
      },
    });
    expect(direct.updatedAt).toBe(direct.lastMessage.createdAt);
  });

  it('filters team chats for a current member', async () => {
    const response = await list(ID.users.binh, '?kind=TEAM');
    expect(response.status).toBe(200);
    const kinds = new Set(response.body.items.map((item: ConversationItem) => item.kind));
    expect([...kinds]).toEqual(['TEAM']);
    const nova = response.body.items.find((item: ConversationItem) => item.id === ID.conversations.novaTeam);
    expect(nova).toMatchObject({ kind: 'TEAM', peer: null, team: { id: ID.teams.nova, name: expect.any(String) } });
  });

  it('orders by latest activity and pages without gaps or repeats', async () => {
    const full = (await list(ID.users.binh, '?limit=50')).body.items as ConversationItem[];
    expect(full.length).toBeGreaterThanOrEqual(2);
    const times = full.map((item) => item.updatedAt);
    expect([...times].sort().reverse()).toEqual(times);

    const fullIds = full.map((item) => item.id);
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await list(ID.users.binh, `?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      expect(response.status).toBe(200);
      const items = response.body.items as ConversationItem[];
      expect(items.map((item) => item.id)).toEqual(fullIds.slice(paged.length, paged.length + 1));
      paged.push(...items.map((item) => item.id));
      cursor = response.body.nextCursor;
      if (cursor) expect(paged.length).toBeLessThan(full.length);
    } while (cursor);
    expect(paged).toEqual(fullIds);
  });

  it('hides a team chat from a member who left', async () => {
    const opened = await api.as(ID.users.dat).get(`/v1/conversations/${ID.conversations.bitwiseTeam}`);
    expect(opened.status).toBe(404);
    expect(opened.body.code).toBe('NOT_FOUND');
    const listed = (await list(ID.users.dat)).body.items.map((item: ConversationItem) => item.id);
    expect(listed).not.toContain(ID.conversations.bitwiseTeam);

    const member = await api.as(ID.users.ngoc).get(`/v1/conversations/${ID.conversations.bitwiseTeam}`);
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({ id: ID.conversations.bitwiseTeam, kind: 'TEAM', team: { id: ID.teams.bitwise } });
  });

  it('returns 404 for strangers and unknown IDs, 400 for malformed IDs', async () => {
    expect((await api.as(ID.users.an).get(`/v1/conversations/${ID.conversations.linhBinhDirect}`)).status).toBe(404);
    expect((await api.as(ID.users.an).get(`/v1/conversations/${randomUUID()}`)).status).toBe(404);
    expect((await api.as(ID.users.an).get('/v1/conversations/abc')).status).toBe(400);
  });

  it('rejects cursors from another account or filter', async () => {
    const linhPage = (await list(ID.users.linh, '?limit=1')).body;
    const binhTeams = (await list(ID.users.binh, '?kind=TEAM&limit=1')).body;
    const binhAll = (await list(ID.users.binh, '?limit=1')).body;
    expect(binhAll.nextCursor).toEqual(expect.any(String));
    if (linhPage.nextCursor) {
      expect((await list(ID.users.binh, `?limit=1&cursor=${linhPage.nextCursor}`)).body.code).toBe('INVALID_CURSOR');
    }
    const otherFilter = await list(ID.users.binh, `?limit=1&cursor=${binhAll.nextCursor}&kind=TEAM`);
    expect(otherFilter.status).toBe(400);
    expect(otherFilter.body.code).toBe('INVALID_CURSOR');
    expect(binhTeams.items).toHaveLength(1);
    expect((await list(ID.users.binh, '?kind=GROUP')).status).toBe(422);
  });
});
