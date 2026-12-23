import 'reflect-metadata';
import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { seedDemoData } from '../prisma/demo-seed.js';
import type { DatabaseService } from '../src/database.service.js';

const databaseUrl = process.env.DATABASE_URL;
const now = new Date('2026-12-16T12:00:00Z');
const competitionId = '98000000-0000-4000-8000-000000000001';
const unprofiledId = randomUUID();
const messageGate = 9812345;

type RecruitingTeam = { id: string; postId: string; conversationId: string };
type AcceptedApplicant = { applicationId: string; membershipId: string };

describe.runIf(Boolean(databaseUrl))('team membership removal over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let isolatedUrl: string;
  let createdDatabase = false;
  let team: RecruitingTeam;
  let member: AcceptedApplicant;
  let otherMember: AcceptedApplicant;
  let captainMembershipId: string;
  const databaseName = `multition_membership_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    createdDatabase = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${databaseName}`;
    isolatedUrl = url.href;
    const client = new pg.Client({ connectionString: isolatedUrl });
    try {
      await client.connect();
      const migrations = new URL('../prisma/migrations/', import.meta.url);
      const entries = await readdir(migrations, { withFileTypes: true });
      const directories = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      for (const directory of directories) {
        await client.query(
          await readFile(new URL(`${directory}/migration.sql`, migrations), 'utf8'),
        );
      }
    } finally {
      await client.end();
    }
    vi.stubEnv('DATABASE_URL', isolatedUrl);
    const { createApp } = await import('../src/app.js');
    const { DatabaseService: DatabaseProvider } = await import('../src/database.service.js');
    const { SupabaseTokenVerifier } = await import('../src/auth/supabase-token-verifier.js');
    app = await createApp();
    database = app.get<DatabaseService>(DatabaseProvider);
    vi.spyOn(app.get(SupabaseTokenVerifier), 'verify').mockImplementation(async (token) => {
      const subjects: Record<string, string> = {
        captain: ID.users.binh,
        'other-captain': ID.users.ha,
        member: ID.users.giang,
        'upper-member': ID.users.giang.toUpperCase(),
        other: ID.users.an,
        outsider: ID.users.linh,
        admin: ID.users.ngoc,
        unprofiled: unprofiledId,
      };
      const userId = subjects[token];
      return userId ? { userId, canModerateCompetitions: token === 'admin' } : null;
    });
    await seedDemoData(database);
    await app.listen(0, '127.0.0.1');
  }, 30_000);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    // Fixture cleanup is restricted to this suite's migrated and seeded database.
    await database.team.deleteMany({ where: { id: { notIn: Object.values(ID.teams) } } });
    await database.conversation.deleteMany({
      where: { id: { notIn: Object.values(ID.conversations) } },
    });
    await database.competition.deleteMany({
      where: { id: { notIn: Object.values(ID.competitions) } },
    });
    await database.idempotencyRecord.deleteMany({});
    await database.competition.create({
      data: {
        id: competitionId,
        title: 'Membership fixture',
        organizerName: 'Fixture organizer',
        category: 'TECHNOLOGY',
        verificationStatus: 'VERIFIED',
        officialUrl: 'https://example.org/membership',
        normalizedOfficialUrl: 'https://example.org/membership',
        minTeamSize: 2,
        maxTeamSize: 4,
      },
    });
    team = await publishTeam('captain', 3);
    member = await acceptApplicant(team.postId, 'member');
    otherMember = await acceptApplicant(team.postId, 'other');
    captainMembershipId = (
      await database.teamMembership.findFirstOrThrow({
        where: { teamId: team.id, role: 'CAPTAIN', endedAt: null },
      })
    ).id;
  });

  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    try {
      await app?.close();
      if (createdDatabase && admin) {
        await admin.query(`DROP DATABASE "${databaseName}"`);
      }
    } finally {
      await admin?.end();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  function postInput(slotsTotal: number) {
    return {
      role: 'Backend developer',
      slotsTotal,
      description: 'Membership fixture post',
      requiredSkills: [],
      commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
      closesAt: '2027-02-01T00:00:00Z',
    };
  }

  async function publishTeam(token: string, targetTeamSize: number): Promise<RecruitingTeam> {
    const response = await request(app!.getHttpServer())
      .post('/v1/recruitment-posts')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        newTeam: { name: 'Membership fixture team', targetTeamSize, competitionId },
        post: postInput(targetTeamSize - 1),
      })
      .expect(201);
    const conversation = await database.teamConversation.findUniqueOrThrow({
      where: { teamId: response.body.team.id },
    });
    return {
      id: response.body.team.id,
      postId: response.body.id,
      conversationId: conversation.conversationId,
    };
  }

  async function acceptApplicant(
    postId: string,
    token: string,
    captain = 'captain',
  ): Promise<AcceptedApplicant> {
    const application = await request(app!.getHttpServer())
      .post(`/v1/recruitment-posts/${postId}/applications`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(201);
    await request(app!.getHttpServer())
      .post(`/v1/applications/${application.body.id}/decision`)
      .set('Authorization', `Bearer ${captain}`)
      .send({ decision: 'ACCEPT' })
      .expect(200);
    const membership = await database.teamMembership.findUniqueOrThrow({
      where: { applicationId: application.body.id },
    });
    return { applicationId: application.body.id, membershipId: membership.id };
  }

  function remove(
    token: string | null = 'member',
    membershipId = member.membershipId,
    teamId = team.id,
  ) {
    const call = request(app!.getHttpServer()).delete(
      `/v1/teams/${teamId}/members/${membershipId}`,
    );
    return token === null ? call : call.set('Authorization', `Bearer ${token}`);
  }

  function get(path: string, token = 'member') {
    return request(app!.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  }

  function send(token = 'member', key = randomUUID(), text = 'Membership test message') {
    return request(app!.getHttpServer())
      .post(`/v1/conversations/${team.conversationId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ text });
  }

  function publishPost() {
    return request(app!.getHttpServer())
      .post('/v1/recruitment-posts')
      .set('Authorization', 'Bearer captain')
      .set('Idempotency-Key', randomUUID())
      .send({ teamId: team.id, post: postInput(1) });
  }

  async function snapshot() {
    return {
      memberships: await database.teamMembership.findMany({ orderBy: { id: 'asc' } }),
      applications: await database.application.findMany({ orderBy: { id: 'asc' } }),
      posts: await database.recruitmentPost.findMany({ orderBy: { id: 'asc' } }),
      messages: await database.message.findMany({ orderBy: { id: 'asc' } }),
      notifications: await database.notification.findMany({ orderBy: { id: 'asc' } }),
      keys: await database.idempotencyRecord.findMany({
        orderBy: [{ userId: 'asc' }, { key: 'asc' }],
      }),
    };
  }

  async function blocker(sql: string, parameters: (string | number)[]) {
    const client = new pg.Client({ connectionString: isolatedUrl });
    await client.connect();
    await client.query('BEGIN');
    await client.query(sql, parameters);
    return client;
  }

  async function waitForLockWaiters(count: number, fragment: string) {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const result = await admin!.query<{ count: string }>(
        `SELECT count(*) FROM pg_stat_activity
         WHERE datname = $1 AND wait_event_type = 'Lock' AND query LIKE $2`,
        [databaseName, `%${fragment}%`],
      );
      if (Number(result.rows[0]!.count) >= count) {
        return;
      }
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error(`Expected ${count} blocked transactions matching ${fragment}`);
  }

  it('requires authentication and onboarding', async () => {
    const before = await snapshot();
    await remove(null).expect(401).expect('WWW-Authenticate', 'Bearer');
    await remove('invalid').expect(401);
    const response = await remove('unprofiled').expect(403);
    expect(response.body.code).toBe('PROFILE_REQUIRED');
    expect(await snapshot()).toEqual(before);
  });

  it.each(['member', 'captain'])(
    'ends only the requested membership as %s, preserving all other data',
    async (token) => {
      const before = await snapshot();
      const response = await remove(token).expect(204).expect('Cache-Control', 'no-store');
      expect(response.text).toBe('');
      const membership = await database.teamMembership.findUniqueOrThrow({
        where: { id: member.membershipId },
      });
      expect(membership).toMatchObject({
        teamId: team.id,
        role: 'MEMBER',
        applicationId: member.applicationId,
        endedAt: now,
      });
      const after = await snapshot();
      const removals = after.notifications.filter(({ type }) => type === 'TEAM_MEMBER_REMOVED');
      expect(removals).toEqual(token === 'captain' ? [expect.objectContaining({
        recipientId: ID.users.giang, actorId: ID.users.binh, applicationId: member.applicationId,
      })] : []);
      expect({ ...after, notifications: after.notifications.filter(({ type }) => type !== 'TEAM_MEMBER_REMOVED') }).toEqual({
        ...before,
        memberships: before.memberships.map((row) =>
          row.id === member.membershipId ? { ...row, endedAt: now } : row,
        ),
      });
      expect((await get(`/v1/applications/${member.applicationId}`).expect(200)).body.status).toBe(
        'ACCEPTED',
      );
      const roster = await get(`/v1/teams/${team.id}`, 'captain').expect(200);
      expect(roster.body.team.confirmedMemberCount).toBe(2);
      expect(roster.body.availableToPublish).toBe(1);
      expect(roster.body.members.map((row: { id: string }) => row.id)).not.toContain(
        member.membershipId,
      );
      expect(roster.body.members.map((row: { id: string }) => row.id)).toContain(
        otherMember.membershipId,
      );
    },
  );

  it('does not let the captain leave', async () => {
    const before = await snapshot();
    const response = await remove('captain', captainMembershipId).expect(409);
    expect(response.body.code).toBe('CAPTAIN_CANNOT_LEAVE');
    expect(await snapshot()).toEqual(before);
  });

  it.each(['outsider', 'admin', 'other-captain'])('hides membership from %s', async (token) => {
    const before = await snapshot();
    const response = await remove(token).expect(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(await snapshot()).toEqual(before);
  });

  it.each(['member', 'other'])(
    'does not let regular member %s remove someone else or the captain',
    async (token) => {
      const targetId = token === 'member' ? otherMember.membershipId : member.membershipId;
      const before = await snapshot();
      for (const membershipId of [targetId, captainMembershipId]) {
        const response = await remove(token, membershipId).expect(403);
        expect(response.body.code).toBe('FORBIDDEN');
      }
      expect(await snapshot()).toEqual(before);
    },
  );

  it('validates path IDs and refuses a membership from another team', async () => {
    const otherTeam = await publishTeam('other-captain', 2);
    const before = await snapshot();
    for (const [teamId, membershipId, status] of [
      ['invalid', member.membershipId, 400],
      [team.id, 'invalid', 400],
      [randomUUID(), member.membershipId, 404],
      [team.id, randomUUID(), 404],
      [otherTeam.id, member.membershipId, 404],
    ] as const) {
      await remove('captain', membershipId, teamId).expect(status);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('normalizes UUID casing without changing the target membership', async () => {
    await remove('upper-member', member.membershipId.toUpperCase(), team.id.toUpperCase()).expect(
      204,
    );
    expect(
      (await database.teamMembership.findUniqueOrThrow({ where: { id: member.membershipId } }))
        .endedAt,
    ).toEqual(now);
  });

  it('replays removal for the owner or current captain without changing the first end time', async () => {
    await remove().expect(204);
    const after = await snapshot();
    vi.setSystemTime(new Date(now.getTime() + 60_000));
    await remove().expect(204);
    await remove('captain').expect(204);
    expect(await snapshot()).toEqual(after);
    await remove('other').expect(403);
    await remove('outsider').expect(404);
    expect(await snapshot()).toEqual(after);
  });

  it('does not let a departed member remove other members', async () => {
    await remove().expect(204);
    const before = await snapshot();
    await remove('member', otherMember.membershipId).expect(404);
    expect(await snapshot()).toEqual(before);
  });

  it.each(['member', 'captain'])(
    'revokes chat and team access after removal by %s but retains history',
    async (token) => {
      const key = randomUUID();
      const sent = await send('member', key).expect(201);
      const beforeRemoval = await snapshot();
      await remove(token).expect(204);
      await get(`/v1/teams/${team.id}`).expect(404);
      await get(`/v1/conversations/${team.conversationId}`).expect(404);
      await get(`/v1/conversations/${team.conversationId}/messages`).expect(404);
      const teams = await get('/v1/me/teams').expect(200);
      expect(teams.body.items.map((row: { team: { id: string } }) => row.team.id)).not.toContain(
        team.id,
      );
      const conversations = await get('/v1/conversations?kind=TEAM').expect(200);
      expect(conversations.body.items.map((row: { id: string }) => row.id)).not.toContain(
        team.conversationId,
      );
      const beforeDeniedSends = await snapshot();
      await send().expect(404);
      await send('member', key).expect(404);
      expect(await snapshot()).toEqual(beforeDeniedSends);
      const history = await get(
        `/v1/conversations/${team.conversationId}/messages`,
        'captain',
      ).expect(200);
      expect(history.body.items.map((row: { id: string }) => row.id)).toContain(sent.body.id);
      expect((await snapshot()).messages).toEqual(beforeRemoval.messages);
      const newMessage = await send('captain').expect(201);
      expect(
        await database.notification.count({
          where: { recipientId: ID.users.giang, messageId: newMessage.body.id },
        }),
      ).toBe(0);
      expect(
        await database.notification.count({
          where: { recipientId: ID.users.an, messageId: newMessage.body.id },
        }),
      ).toBe(1);
    },
  );

  it('returns capacity for a new post without reducing historical slots or reopening the filled post', async () => {
    const full = await get(`/v1/teams/${team.id}`, 'captain').expect(200);
    expect(full.body.availableToPublish).toBe(0);
    const before = await database.recruitmentPost.findUniqueOrThrow({ where: { id: team.postId } });
    expect(before).toMatchObject({ status: 'FILLED', slotsTotal: 2, slotsFilled: 2 });
    const blocked = await publishPost().expect(409);
    expect(blocked.body.code).toBe('TEAM_CAPACITY_EXCEEDED');
    await remove().expect(204);
    const published = await publishPost().expect(201);
    expect(published.body).toMatchObject({ status: 'OPEN', slotsTotal: 1, slotsFilled: 0 });
    expect(
      await database.recruitmentPost.findUniqueOrThrow({ where: { id: team.postId } }),
    ).toEqual(before);
    const after = await get(`/v1/teams/${team.id}`, 'captain').expect(200);
    expect(after.body).toMatchObject({ openReservedSeats: 1, availableToPublish: 0 });
  });

  it('allows a removed member to reapply to the same post while it has open seats', async () => {
    await database.team.update({ where: { id: team.id }, data: { targetTeamSize: 4 } });
    await database.recruitmentPost.update({ where: { id: team.postId }, data: { status: 'OPEN', slotsTotal: 3 } });
    await remove('captain').expect(204);
    await remove('captain').expect(204);
    const inbox = await get('/v1/notifications').expect(200);
    expect(inbox.body.items.filter((item: { type: string }) => item.type === 'TEAM_MEMBER_REMOVED')).toEqual([
      expect.objectContaining({ target: { kind: 'APPLICATION', id: member.applicationId } }),
    ]);
    const old = await get(`/v1/applications/${member.applicationId}`).expect(200);
    expect(old.body).toMatchObject({ status: 'ACCEPTED', membershipEndedAt: now.toISOString() });
    const post = await get(`/v1/recruitment-posts/${team.postId}`).expect(200);
    expect(post.body.viewer).toEqual({ applicationId: null, applyBlockedReason: null });
    const apply = () => request(app!.getHttpServer()).post(`/v1/recruitment-posts/${team.postId}/applications`)
      .set('Authorization', 'Bearer member').set('Idempotency-Key', randomUUID()).send({ message: 'Nộp lại' });
    const repeated = await Promise.all([apply(), apply()]);
    expect(repeated.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(repeated.find(({ status }) => status === 409)?.body.code).toEqual('APPLICATION_EXISTS');
    expect(repeated.find(({ status }) => status === 201)?.body.id).not.toEqual(member.applicationId);
  });

  it('does not end a later membership in the same team when replaying the old membership ID', async () => {
    const key = randomUUID();
    await send('member', key).expect(201);
    await remove().expect(204);
    const duplicate = await request(app!.getHttpServer())
      .post(`/v1/recruitment-posts/${team.postId}/applications`)
      .set('Authorization', 'Bearer member')
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(409);
    expect(duplicate.body).toMatchObject({ code: 'POST_NOT_OPEN' });
    const post = await publishPost().expect(201);
    const rejoined = await acceptApplicant(post.body.id, 'member');
    expect(rejoined.membershipId).not.toBe(member.membershipId);
    const before = await snapshot();
    await remove('member', member.membershipId).expect(204);
    await remove('captain', member.membershipId).expect(204);
    expect(await snapshot()).toEqual(before);
    expect(
      (await database.teamMembership.findUniqueOrThrow({ where: { id: rejoined.membershipId } }))
        .endedAt,
    ).toBeNull();
    await get(`/v1/conversations/${team.conversationId}`).expect(200);
    await send('member', key).expect(200);
    await remove('member', rejoined.membershipId).expect(204);
    await get(`/v1/conversations/${team.conversationId}`).expect(404);
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: post.body.id } }))
        .slotsFilled,
    ).toBe(1);
  });

  it('can join another team in the same competition after leaving, while the old decision stays accepted', async () => {
    const otherTeam = await publishTeam('other-captain', 2);
    await remove().expect(204);
    const joined = await acceptApplicant(otherTeam.postId, 'member', 'other-captain');
    const before = await snapshot();
    await remove('member', member.membershipId).expect(204);
    const replay = await request(app!.getHttpServer())
      .post(`/v1/applications/${member.applicationId}/decision`)
      .set('Authorization', 'Bearer captain')
      .send({ decision: 'ACCEPT' })
      .expect(200);
    expect(replay.body.status).toBe('ACCEPTED');
    expect(await snapshot()).toEqual(before);
    expect(
      await database.teamMembership.findUniqueOrThrow({ where: { id: joined.membershipId } }),
    ).toMatchObject({ teamId: otherTeam.id, endedAt: null });
    expect(
      await database.teamMembership.count({
        where: { userId: ID.users.giang, competitionId, endedAt: null },
      }),
    ).toBe(1);
    await get(`/v1/conversations/${otherTeam.conversationId}`).expect(200);
    await get(`/v1/conversations/${team.conversationId}`).expect(404);
  });

  it('does not record an end time before joining when the API clock is behind', async () => {
    vi.setSystemTime(new Date(now.getTime() - 60_000));
    await remove().expect(204);
    const membership = await database.teamMembership.findUniqueOrThrow({
      where: { id: member.membershipId },
    });
    expect(membership.endedAt).toEqual(membership.joinedAt);
  });

  it.each(['member', 'captain'])(
    'serializes concurrent removal and replay by %s',
    async (secondCaller) => {
      const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
        team.id,
      ]);
      const pending = Promise.all([
        remove().then((response) => response),
        remove(secondCaller).then((response) => response),
      ]);
      try {
        await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id');
        await lock.query('COMMIT');
        expect((await pending).map(({ status }) => status)).toEqual([204, 204]);
        expect(
          (await database.teamMembership.findUniqueOrThrow({ where: { id: member.membershipId } }))
            .endedAt,
        ).toEqual(now);
        expect(
          await database.teamMembership.count({ where: { teamId: team.id, endedAt: null } }),
        ).toBe(2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await pending;
      }
    },
  );

  it.each([true, false])(
    'serializes removal with publication: removalFirst=%s',
    async (removalFirst) => {
      const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
        team.id,
      ]);
      const first = (removalFirst ? remove() : publishPost()).then((response) => response);
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
        second = (removalFirst ? publishPost() : remove()).then((response) => response);
        await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        if (removalFirst) {
          expect([firstResponse.status, secondResponse.status]).toEqual([204, 201]);
        } else {
          expect([firstResponse.status, secondResponse.status]).toEqual([409, 204]);
          expect(firstResponse.body.code).toBe('TEAM_CAPACITY_EXCEEDED');
          await publishPost().expect(201);
        }
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it('waits for a real in-flight chat send before ending membership', async () => {
    await database.$executeRawUnsafe(`
      CREATE FUNCTION pause_membership_send() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.conversation_id = '${team.conversationId}'::uuid AND NEW.sender_id = '${ID.users.giang}'::uuid
        THEN PERFORM pg_advisory_xact_lock(${messageGate}); END IF;
        RETURN NEW;
      END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER pause_membership_send BEFORE INSERT ON message
      FOR EACH ROW EXECUTE FUNCTION pause_membership_send()
    `);
    const lock = await blocker('SELECT pg_advisory_xact_lock($1)', [messageGate]);
    const pendingSend = send().then((response) => response);
    let departure: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'INSERT INTO');
      departure = remove().then((response) => response);
      await waitForLockWaiters(1, 'FROM team_membership');
      await lock.query('COMMIT');
      const sent = await pendingSend;
      expect(sent.status).toBe(201);
      expect((await departure).status).toBe(204);
      expect(await database.message.findUnique({ where: { id: sent.body.id } })).not.toBeNull();
      await send().expect(404);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pendingSend;
      await departure;
      await database.$executeRawUnsafe('DROP TRIGGER pause_membership_send ON message');
      await database.$executeRawUnsafe('DROP FUNCTION pause_membership_send()');
    }
  });

  it('makes a chat send wait for in-flight removal and then denies it', async () => {
    await database.$executeRawUnsafe(`
      CREATE FUNCTION pause_membership_removal() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.membership_id = '${member.membershipId}'::uuid AND NEW.ended_at IS NOT NULL
        THEN PERFORM pg_advisory_xact_lock(${messageGate}); END IF;
        RETURN NEW;
      END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER pause_membership_removal BEFORE UPDATE ON team_membership
      FOR EACH ROW EXECUTE FUNCTION pause_membership_removal()
    `);
    const lock = await blocker('SELECT pg_advisory_xact_lock($1)', [messageGate]);
    const departure = remove().then((response) => response);
    let pendingSend: Promise<request.Response> | undefined;
    const key = randomUUID();
    try {
      await waitForLockWaiters(1, 'UPDATE');
      pendingSend = send('member', key).then((response) => response);
      await waitForLockWaiters(1, 'FOR SHARE');
      await lock.query('COMMIT');
      expect((await departure).status).toBe(204);
      expect((await pendingSend).status).toBe(404);
      expect(
        await database.idempotencyRecord.count({ where: { userId: ID.users.giang, key } }),
      ).toBe(0);
      expect(await database.message.count({ where: { conversationId: team.conversationId } })).toBe(
        0,
      );
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await departure;
      await pendingSend;
      await database.$executeRawUnsafe('DROP TRIGGER pause_membership_removal ON team_membership');
      await database.$executeRawUnsafe('DROP FUNCTION pause_membership_removal()');
    }
  });

  it('rechecks current captain permission after waiting for the team lock', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [team.id]);
    const pending = remove('captain').then((response) => response);
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
      await lock.query('UPDATE team_membership SET ended_at = $1 WHERE membership_id = $2', [
        now,
        captainMembershipId,
      ]);
      await lock.query(
        `INSERT INTO team_membership (team_id, competition_id, user_id, role, joined_at)
         VALUES ($1, $2, $3, 'CAPTAIN', $4)`,
        [team.id, competitionId, ID.users.ha, now],
      );
      await lock.query('COMMIT');
      expect((await pending).status).toBe(404);
      expect(
        (await database.teamMembership.findUniqueOrThrow({ where: { id: member.membershipId } }))
          .endedAt,
      ).toBeNull();
      await remove('other-captain').expect(204);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rolls back removal when persistence fails and allows a subsequent retry', async () => {
    await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_membership_removal() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.membership_id = '${member.membershipId}'::uuid
        THEN RAISE EXCEPTION 'injected removal failure'; END IF;
        RETURN NEW;
      END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_membership_removal AFTER UPDATE ON team_membership
      FOR EACH ROW EXECUTE FUNCTION fail_membership_removal()
    `);
    const before = await snapshot();
    try {
      await remove().expect(500);
      expect(await snapshot()).toEqual(before);
      await get(`/v1/conversations/${team.conversationId}`).expect(200);
    } finally {
      await database.$executeRawUnsafe('DROP TRIGGER fail_membership_removal ON team_membership');
      await database.$executeRawUnsafe('DROP FUNCTION fail_membership_removal()');
    }
    await remove().expect(204);
  });

  it('documents membership removal without changing existing team reads', async () => {
    const response = await get('/api-docs-json').expect(200);
    const operation = response.body.paths['/v1/teams/{teamId}/members/{membershipId}'].delete;
    expect(operation.operationId).toBe('removeTeamMembership');
    expect(operation.responses['204'].content).toBeUndefined();
    expect(Object.keys(operation.responses)).toEqual(
      expect.arrayContaining(['204', '400', '401', '403', '404', '409', 'default']),
    );
    expect(operation.parameters.map((parameter: { name: string }) => parameter.name)).toEqual([
      'teamId',
      'membershipId',
    ]);
    expect(response.body.paths['/v1/teams/{teamId}'].get.operationId).toBe('getTeam');
  });
});
