import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cleanupProfiles, createProfiles, startApi, type TestApi } from './helpers/api.js';
import { addTeamMember, cleanupTeamFixture, createTeamFixture, leaveTeam, type TeamFixture } from './helpers/team.js';

describe.runIf(Boolean(process.env.DATABASE_URL))('team chat API', () => {
  let api: TestApi;
  let profiles: string[] = [];
  let captain: string;
  let m1: string;
  let m2: string;
  let outsider: string;
  let team: TeamFixture;
  const extraTeams: TeamFixture[] = [];

  beforeAll(async () => {
    api = await startApi({ seedDemo: true });
    profiles = await createProfiles(api.database, 4, 'Team chat');
    [captain, m1, m2, outsider] = profiles as [string, string, string, string];
    team = await createTeamFixture(api.database, captain, [m1, m2]);
  }, 30_000);

  afterAll(async () => {
    if (!api) return;
    try {
      for (const fixture of [team, ...extraTeams]) await cleanupTeamFixture(api.database, fixture);
      await cleanupProfiles(api.database, profiles);
    } finally {
      await api.close();
    }
  });

  const messagesPath = (conversationId: string) => `/v1/conversations/${conversationId}/messages`;
  const send = (from: string, conversationId: string, text: string, key: string = randomUUID()) =>
    api.as(from).post(messagesPath(conversationId), { text }, key);
  const messageNotifications = (recipientId: string, messageId: string) =>
    api.database.notification.count({ where: { recipientId, type: 'MESSAGE_RECEIVED', messageId } });

  /** Đội riêng cho các ca làm thay đổi đội hình, để không ảnh hưởng đội chung. */
  async function newTeam(memberCount: number) {
    const ids = await createProfiles(api.database, memberCount + 1, 'Team chat extra');
    profiles.push(...ids);
    const [lead, ...members] = ids as [string, ...string[]];
    const fixture = await createTeamFixture(api.database, lead, members);
    extraTeams.push(fixture);
    return { fixture, lead, members };
  }

  it('notifies every current member except the sender', async () => {
    const response = await send(m1, team.conversationId, 'Chào cả đội');
    expect(response.status).toBe(201);
    const messageId = response.body.id as string;
    expect(await messageNotifications(captain, messageId)).toBe(1);
    expect(await messageNotifications(m2, messageId)).toBe(1);
    expect(await messageNotifications(m1, messageId)).toBe(0);
  });

  it('counts unread conversations once and keeps later messages unread until opened', async () => {
    const { fixture, lead, members: [reader] } = await newTeam(1) as { fixture: TeamFixture; lead: string; members: [string] };
    const first = await send(lead, fixture.conversationId, 'Tin đầu tiên');
    await sleep(5);
    const second = await send(lead, fixture.conversationId, 'Tin thứ hai');
    const chatRequest = await api.as(outsider).post('/v1/chat-requests', { recipientId: reader, text: 'Xin chào' }, randomUUID());
    expect([first.status, second.status, chatRequest.status]).toEqual([201, 201, 201]);
    const unread = () => api.as(reader).get('/v1/conversations/unread');
    const read = (messageId: string) => api.as(reader).patch(`/v1/conversations/${fixture.conversationId}/read`, { messageId });
    expect((await unread()).body).toEqual({ conversationIds: [fixture.conversationId], requestIds: [chatRequest.body.id] });
    expect((await read(first.body.id)).status).toBe(204);
    expect((await unread()).body.conversationIds).toEqual([fixture.conversationId]);
    expect((await read(second.body.id)).status).toBe(204);
    expect((await unread()).body).toEqual({ conversationIds: [], requestIds: [chatRequest.body.id] });
    expect((await api.as(reader).patch(`/v1/chat-requests/${chatRequest.body.id}/read`)).status).toBe(204);
    expect((await unread()).body).toEqual({ conversationIds: [], requestIds: [] });
  });

  it('lets a newly accepted member read earlier history', async () => {
    const { fixture, lead } = await newTeam(1);
    const earlier = await send(lead, fixture.conversationId, 'Tin trước khi có người mới');
    const [newcomer] = await createProfiles(api.database, 1, 'Team chat newcomer') as [string];
    profiles.push(newcomer);
    await addTeamMember(api.database, fixture, newcomer);

    const history = await api.as(newcomer).get(messagesPath(fixture.conversationId));
    expect(history.status).toBe(200);
    expect(history.body.items.map((item: { id: string }) => item.id)).toContain(earlier.body.id);
  });

  it('refuses a member who left but keeps their messages', async () => {
    const { fixture, lead, members: [leaver] } = await newTeam(1) as { fixture: TeamFixture; lead: string; members: [string] };
    const sent = await send(leaver, fixture.conversationId, 'Tin trước khi rời đội');
    expect(sent.status).toBe(201);
    await leaveTeam(api.database, fixture, leaver);

    expect((await api.as(leaver).get(`/v1/conversations/${fixture.conversationId}`)).status).toBe(404);
    expect((await send(leaver, fixture.conversationId, 'Tin sau khi rời đội')).status).toBe(404);
    const listed = await api.as(leaver).get('/v1/conversations?kind=TEAM');
    expect(listed.body.items.map((item: { id: string }) => item.id)).not.toContain(fixture.conversationId);

    const history = await api.as(lead).get(messagesPath(fixture.conversationId));
    expect(history.body.items.map((item: { id: string }) => item.id)).toContain(sent.body.id);
    const after = await send(lead, fixture.conversationId, 'Tin của trưởng đội sau khi có người rời');
    expect(after.status).toBe(201);
    expect(await messageNotifications(leaver, after.body.id)).toBe(0);
  });

  it('rejects a retry with the same key after leaving', async () => {
    const { fixture, members: [leaver] } = await newTeam(1) as { fixture: TeamFixture; lead: string; members: [string] };
    const key = randomUUID();
    expect((await send(leaver, fixture.conversationId, 'Gửi lại sau khi rời', key)).status).toBe(201);
    await leaveTeam(api.database, fixture, leaver);
    const retry = await send(leaver, fixture.conversationId, 'Gửi lại sau khi rời', key);
    expect(retry.status).toBe(404);
    expect(retry.body.code).toBe('NOT_FOUND');
  });

  it('waits for a leave in progress, then refuses the message', async () => {
    const { fixture, members: [leaver] } = await newTeam(1) as { fixture: TeamFixture; lead: string; members: [string] };
    let settled = false;
    let pending: ReturnType<typeof send> | undefined;
    await api.database.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE team_membership SET ended_at = GREATEST(now(), joined_at)
        WHERE team_id = ${fixture.teamId}::uuid AND user_id = ${leaver}::uuid AND ended_at IS NULL`;
      pending = send(leaver, fixture.conversationId, 'Gửi trong lúc rời đội');
      void pending.finally(() => { settled = true; });
      await sleep(500);
      expect(settled).toBe(false);
    });
    const response = await pending!;
    expect(response.status).toBe(404);
    expect(await api.database.message.count({ where: { conversationId: fixture.conversationId, senderId: leaver } })).toBe(0);
  });

  it('hides the team chat from outsiders', async () => {
    expect((await api.as(outsider).get(`/v1/conversations/${team.conversationId}`)).status).toBe(404);
    expect((await api.as(outsider).get(messagesPath(team.conversationId))).status).toBe(404);
    expect((await send(outsider, team.conversationId, 'Người ngoài gửi')).status).toBe(404);
  });
});
