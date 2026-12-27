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
import type { ApplicationStatus } from '../src/generated/prisma/enums.js';

const databaseUrl = process.env.DATABASE_URL;
const now = new Date('2026-12-16T12:00:00Z');
const competitionId = '91000000-0000-4000-8000-000000000001';
const pendingId = '91000000-0000-4000-8000-000000000002';
const destinationId = '91000000-0000-4000-8000-000000000003';
const teamA = '92000000-0000-4000-8000-000000000001';
const teamB = '92000000-0000-4000-8000-000000000002';
const postA = '93000000-0000-4000-8000-000000000001';
const postA2 = '93000000-0000-4000-8000-000000000002';
const postB = '93000000-0000-4000-8000-000000000003';
const expiredB = '93000000-0000-4000-8000-000000000004';
const cvId = '94000000-0000-4000-8000-000000000001';
const conversationA = '95000000-0000-4000-8000-000000000001';
const conversationB = '95000000-0000-4000-8000-000000000002';
const expiredAt = new Date(now.getTime() - 1000);
const unprofiledId = randomUUID();

describe.runIf(Boolean(databaseUrl))('application withdrawal and decisions over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let isolatedUrl: string;
  let createdDatabase = false;
  let giangA: string;
  let anA: string;
  let giangA2: string;
  let giangB: string;
  let anB: string;
  let giangExpired: string;
  let datExpired: string;
  const databaseName = `multition_resolution_${randomUUID().replaceAll('-', '')}`;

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
        applicant: ID.users.giang,
        an: ID.users.an,
        dat: ID.users.dat,
        captain: ID.users.binh,
        'captain-b': ID.users.ha,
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
    // All fixtures live in this suite's migrated/seeded database, never in the developer DB.
    await database.team.deleteMany({ where: { id: { notIn: Object.values(ID.teams) } } });
    await database.conversation.deleteMany({
      where: { id: { notIn: Object.values(ID.conversations) } },
    });
    await database.competition.deleteMany({
      where: { id: { notIn: Object.values(ID.competitions) } },
    });
    await database.cvDocument.deleteMany({ where: { id: cvId } });
    await database.idempotencyRecord.deleteMany({});
    await database.competition.createMany({
      data: [competitionId, pendingId, destinationId].map((id) => ({
        id,
        title: 'Resolution fixture',
        organizerName: 'Fixture organizer',
        category: 'TECHNOLOGY',
        officialUrl: `https://example.org/resolution/${id}`,
        normalizedOfficialUrl: `https://example.org/resolution/${id}`,
        verificationStatus: id === pendingId ? 'PENDING_VERIFICATION' : 'VERIFIED',
        minTeamSize: 2,
        maxTeamSize: 5,
      })),
    });
    for (const [id, userId, conversationId] of [
      [teamA, ID.users.binh, conversationA],
      [teamB, ID.users.ha, conversationB],
    ] as const) {
      await database.team.create({
        data: {
          id,
          competitionId,
          name: `Resolution team ${id}`,
          targetTeamSize: 3,
          memberships: {
            create: { userId, role: 'CAPTAIN', joinedAt: new Date(now.getTime() - 86_400_000) },
          },
          conversation: {
            create: { conversation: { create: { id: conversationId, kind: 'TEAM' } } },
          },
        },
      });
    }
    await database.recruitmentPost.createMany({
      data: [postA, postA2, postB, expiredB].map((id) => ({
        id,
        teamId: [postA, postA2].includes(id) ? teamA : teamB,
        role: 'Backend developer',
        description: 'Application resolution fixture',
        slotsTotal: 1,
        commitmentMode: 'ONLINE',
        minHoursPerWeek: 1,
        maxHoursPerWeek: 2,
        closesAt: id === expiredB ? expiredAt : new Date('2027-02-01T00:00:00Z'),
        createdAt: new Date(now.getTime() - 86_400_000),
      })),
    });
    await database.cvDocument.create({
      data: {
        id: cvId,
        userId: ID.users.giang,
        objectKey: `private/${cvId}.pdf`,
        fileName: 'cv.pdf',
        sizeBytes: 1000,
      },
    });
    giangA = await createApplication(postA, ID.users.giang, cvId);
    anA = await createApplication(postA, ID.users.an);
    giangA2 = await createApplication(postA2, ID.users.giang);
    giangB = await createApplication(postB, ID.users.giang);
    anB = await createApplication(postB, ID.users.an);
    giangExpired = await createApplication(expiredB, ID.users.giang);
    datExpired = await createApplication(expiredB, ID.users.dat);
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

  async function createApplication(
    postId: string,
    applicantId: string,
    sharedCvId: string | null = null,
  ) {
    const application = await database.application.create({
      data: { postId, applicantId, cvId: sharedCvId, createdAt: new Date(now.getTime() - 10_000) },
    });
    return application.id;
  }

  function resolve(
    id: string,
    action: 'ACCEPT' | 'REJECT' | 'WITHDRAW',
    token: string | null = 'captain',
  ) {
    const suffix = action === 'WITHDRAW' ? 'withdraw' : 'decision';
    const call = request(app!.getHttpServer()).post(`/v1/applications/${id}/${suffix}`);
    if (token !== null) {
      call.set('Authorization', `Bearer ${token}`);
    }
    return action === 'WITHDRAW' ? call : call.send({ decision: action });
  }

  function get(path: string, token = 'applicant') {
    return request(app!.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  }

  async function snapshot() {
    return {
      applications: await database.application.findMany({ orderBy: { id: 'asc' } }),
      posts: await database.recruitmentPost.findMany({ orderBy: { id: 'asc' } }),
      memberships: await database.teamMembership.findMany({ orderBy: { id: 'asc' } }),
      notifications: await database.notification.findMany({ orderBy: { id: 'asc' } }),
      conversations: await database.conversation.findMany({ orderBy: { id: 'asc' } }),
    };
  }

  async function blocker(sql: string, parameters: string[]) {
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

  async function assertClosed(id: string, reason: string, resolvedAt = now) {
    expect(await database.application.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'CLOSED',
      closedReason: reason,
      resolvedAt,
    });
    expect(
      await database.notification.count({
        where: { applicationId: id, type: 'APPLICATION_CLOSED' },
      }),
    ).toBe(1);
  }

  async function moveToPending() {
    await database.team.updateMany({
      where: { id: { in: [teamA, teamB] } },
      data: { competitionId: pendingId },
    });
  }

  it.each(['WITHDRAW', 'ACCEPT', 'REJECT'] as const)(
    'requires authentication and onboarding for %s',
    async (action) => {
      await resolve(giangA, action, null).expect(401).expect('WWW-Authenticate', 'Bearer');
      await resolve(giangA, action, 'invalid').expect(401);
      const missingProfile = await resolve(giangA, action, 'unprofiled').expect(403);
      expect(missingProfile.body.code).toBe('PROFILE_REQUIRED');
    },
  );

  it.each(['WITHDRAW', 'ACCEPT', 'REJECT'] as const)(
    'checks visibility and action permissions for %s',
    async (action) => {
      const before = await snapshot();
      for (const token of ['outsider', 'admin', 'captain-b']) {
        await resolve(giangA, action, token).expect(404);
      }
      const wrongRole = action === 'WITHDRAW' ? 'captain' : 'applicant';
      const response = await resolve(giangA, action, wrongRole).expect(403);
      expect(response.body.code).toBe('FORBIDDEN');
      await resolve(randomUUID(), action).expect(404);
      await resolve('invalid', action).expect(400);
      expect(await snapshot()).toEqual(before);
    },
  );

  it('withdraws and notifies the current captain once without changing seats or memberships', async () => {
    await moveToPending();
    const before = await snapshot();
    const response = await resolve(giangA, 'WITHDRAW', 'applicant')
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({
      id: giangA,
      status: 'WITHDRAWN',
      closedReason: null,
      resolvedAt: now.toISOString(),
      cvShared: true,
      canDownloadCv: true,
    });
    expect(
      await database.notification.findMany({ where: { applicationId: giangA } }),
    ).toMatchObject([
      { type: 'APPLICATION_WITHDRAWN', recipientId: ID.users.binh, actorId: ID.users.giang },
    ]);
    const after = await snapshot();
    expect(after.posts).toEqual(before.posts);
    expect(after.memberships).toEqual(before.memberships);
    vi.setSystemTime(new Date(now.getTime() + 1000));
    const replay = await resolve(giangA, 'WITHDRAW', 'applicant').expect(200);
    expect(replay.body).toEqual(response.body);
    expect(await snapshot()).toEqual(after);
    const path = `/v1/recruitment-posts/${postA}`;
    const detail = () => request(app!.getHttpServer()).get(path).set('Authorization', 'Bearer applicant');
    expect((await detail().expect(200)).body.viewer).toEqual({
      applicationId: null, applyBlockedReason: null, canReapply: true,
    });
    const submit = (key: string) => request(app!.getHttpServer())
      .post(path + '/applications')
      .set('Authorization', 'Bearer applicant')
      .set('Idempotency-Key', key)
      .send({});
    const key = randomUUID();
    const created = await submit(key).expect(201);
    expect(created.body.id).not.toBe(giangA);
    expect(created.body).toMatchObject({ status: 'PENDING', cvShared: false });
    expect((await submit(key)).body.id).toBe(created.body.id);
    expect((await submit(randomUUID()).expect(409)).body).toMatchObject({
      code: 'APPLICATION_EXISTS', resource: { id: created.body.id },
    });
    expect((await detail()).body.viewer).toEqual({
      applicationId: created.body.id, applyBlockedReason: 'APPLICATION_EXISTS',
    });
    await resolve(giangA, 'WITHDRAW', 'applicant').expect(200);
    expect((await database.application.findUniqueOrThrow({ where: { id: giangA } })).status).toBe('WITHDRAWN');
    await resolve(created.body.id, 'REJECT').expect(200);
    expect((await submit(randomUUID()).expect(409)).body.code).toBe('APPLICATION_EXISTS');
  });

  it('rejects while verification is pending and preserves the post and membership counts', async () => {
    await moveToPending();
    const before = await snapshot();
    const response = await resolve(giangA, 'REJECT').expect(200);
    expect(response.body).toMatchObject({
      status: 'REJECTED',
      closedReason: null,
      resolvedAt: now.toISOString(),
      cvShared: true,
      canDownloadCv: false,
    });
    const after = await snapshot();
    expect(after.posts).toEqual(before.posts);
    expect(after.memberships).toEqual(before.memberships);
    expect(
      await database.notification.findMany({ where: { applicationId: giangA } }),
    ).toMatchObject([
      { type: 'APPLICATION_REJECTED', recipientId: ID.users.giang, actorId: ID.users.binh },
    ]);
    await resolve(giangA, 'REJECT').expect(200);
    expect(await snapshot()).toEqual(after);
  });

  it('leaves the entire transaction unchanged when ACCEPT requires verification', async () => {
    await moveToPending();
    const before = await snapshot();
    const response = await resolve(giangA, 'ACCEPT').expect(409);
    expect(response.body.code).toBe('COMPETITION_NOT_VERIFIED');
    expect(await snapshot()).toEqual(before);
  });

  it('accepts the last seat, closes affected applications and grants existing team chat access', async () => {
    const unrelated = await database.application.findUniqueOrThrow({
      where: { id: ID.applications.giangToNovaMobilePending },
    });
    await get(`/v1/conversations/${conversationA}`).expect(404);
    const response = await resolve(giangA, 'ACCEPT').expect(200);
    expect(response.body).toMatchObject({
      id: giangA,
      status: 'ACCEPTED',
      closedReason: null,
      resolvedAt: now.toISOString(),
      cvShared: true,
      canDownloadCv: false,
    });
    expect(
      await database.teamMembership.findMany({ where: { applicationId: giangA } }),
    ).toMatchObject([
      {
        teamId: teamA,
        competitionId,
        userId: ID.users.giang,
        role: 'MEMBER',
        endedAt: null,
        joinedAt: now,
      },
    ]);
    expect(
      await database.recruitmentPost.findUniqueOrThrow({ where: { id: postA } }),
    ).toMatchObject({
      status: 'FILLED',
      slotsFilled: 1,
      slotsTotal: 1,
    });
    await assertClosed(anA, 'POST_FILLED');
    await assertClosed(giangA2, 'ALREADY_IN_TEAM');
    await assertClosed(giangB, 'ALREADY_IN_TEAM');
    await assertClosed(giangExpired, 'POST_EXPIRED', expiredAt);
    await assertClosed(datExpired, 'POST_EXPIRED', expiredAt);
    expect((await database.application.findUniqueOrThrow({ where: { id: anB } })).status).toBe(
      'PENDING',
    );
    expect(await database.application.findUniqueOrThrow({ where: { id: unrelated.id } })).toEqual(
      unrelated,
    );
    expect(
      await database.notification.findMany({ where: { applicationId: giangA } }),
    ).toMatchObject([
      { type: 'APPLICATION_ACCEPTED', recipientId: ID.users.giang, actorId: ID.users.binh },
    ]);
    const inbox = await get('/v1/notifications').expect(200);
    expect(inbox.body.items).toContainEqual(
      expect.objectContaining({
        type: 'APPLICATION_ACCEPTED',
        target: { kind: 'APPLICATION', id: giangA },
      }),
    );
    const team = await get(`/v1/teams/${teamA}`).expect(200);
    expect(team.body.team.confirmedMemberCount).toBe(2);
    expect(team.body.members).toContainEqual(
      expect.objectContaining({
        role: 'MEMBER',
        user: expect.objectContaining({ id: ID.users.giang }),
      }),
    );
    await get('/v1/me/teams').expect(200);
    await get(`/v1/conversations/${conversationA}`).expect(200);
    await get(`/v1/conversations/${conversationB}`).expect(404);
    await request(app!.getHttpServer())
      .post(`/v1/conversations/${conversationA}/messages`)
      .set('Authorization', 'Bearer applicant')
      .set('Idempotency-Key', randomUUID())
      .send({ text: 'Hello team' })
      .expect(201);
    expect(
      await database.conversation.count({ where: { id: { in: [conversationA, conversationB] } } }),
    ).toBe(2);
    const owner = await get(`/v1/applications/${giangA}`).expect(200);
    expect(owner.body.canDownloadCv).toBe(true);
    const beforeReplay = await snapshot();
    vi.setSystemTime(new Date('2027-03-01T00:00:00Z'));
    const replay = await resolve(giangA, 'ACCEPT').expect(200);
    expect(replay.body).toEqual(response.body);
    expect(await snapshot()).toEqual(beforeReplay);
  });

  it('leaves a multi-seat post open until its final acceptance', async () => {
    await database.team.update({ where: { id: teamA }, data: { targetTeamSize: 4 } });
    await database.recruitmentPost.update({ where: { id: postA }, data: { slotsTotal: 2 } });
    await resolve(giangA, 'ACCEPT').expect(200);
    expect(
      await database.recruitmentPost.findUniqueOrThrow({ where: { id: postA } }),
    ).toMatchObject({ status: 'OPEN', slotsFilled: 1 });
    expect((await database.application.findUniqueOrThrow({ where: { id: anA } })).status).toBe(
      'PENDING',
    );
    await resolve(anA, 'ACCEPT').expect(200);
    expect(
      await database.recruitmentPost.findUniqueOrThrow({ where: { id: postA } }),
    ).toMatchObject({ status: 'FILLED', slotsFilled: 2 });
    expect(await database.teamMembership.count({ where: { teamId: teamA, endedAt: null } })).toBe(
      3,
    );
  });

  it.each(['ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CLOSED'] as const)(
    'preserves terminal %s and rejects conflicting decisions',
    async (status: ApplicationStatus) => {
      await database.application.update({
        where: { id: giangA },
        data: { status, closedReason: status === 'CLOSED' ? 'POST_CLOSED' : null, resolvedAt: now },
      });
      const before = await snapshot();
      for (const action of ['ACCEPT', 'REJECT', 'WITHDRAW'] as const) {
        const matching =
          { ACCEPT: 'ACCEPTED', REJECT: 'REJECTED', WITHDRAW: 'WITHDRAWN' }[action] === status;
        const response = await resolve(
          giangA,
          action,
          action === 'WITHDRAW' ? 'applicant' : 'captain',
        ).expect(matching ? 200 : 409);
        if (!matching) {
          expect(response.body).toMatchObject({
            code: 'APPLICATION_NOT_PENDING',
            resource: { kind: 'APPLICATION', id: giangA },
          });
        }
      }
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each(['WITHDRAW', 'REJECT', 'ACCEPT'] as const)(
    'commits expiry rather than %s and keeps expiration time and notifications on retry',
    async (action) => {
      await moveToPending();
      const token = action === 'WITHDRAW' ? 'applicant' : 'captain-b';
      const response = await resolve(giangExpired, action, token).expect(409);
      expect(response.body.code).toBe('APPLICATION_NOT_PENDING');
      await assertClosed(giangExpired, 'POST_EXPIRED', expiredAt);
      await assertClosed(datExpired, 'POST_EXPIRED', expiredAt);
      const beforeReplay = await snapshot();
      await resolve(giangExpired, action, token).expect(409);
      expect(await snapshot()).toEqual(beforeReplay);
    },
  );

  it('does not overwrite other terminal decisions during post filling and membership closure', async () => {
    await database.application.update({
      where: { id: anA },
      data: { status: 'REJECTED', resolvedAt: now },
    });
    await database.application.update({
      where: { id: giangB },
      data: { status: 'WITHDRAWN', resolvedAt: now },
    });
    await resolve(giangA, 'ACCEPT').expect(200);
    expect((await database.application.findUniqueOrThrow({ where: { id: anA } })).status).toBe(
      'REJECTED',
    );
    expect((await database.application.findUniqueOrThrow({ where: { id: giangB } })).status).toBe(
      'WITHDRAWN',
    );
    expect(
      await database.notification.count({ where: { applicationId: { in: [anA, giangB] } } }),
    ).toBe(0);
  });

  it('rechecks the current captain before replaying an already recorded decision', async () => {
    await resolve(giangA, 'REJECT').expect(200);
    await database.teamMembership.updateMany({
      where: { teamId: teamA, role: 'CAPTAIN' },
      data: { endedAt: now },
    });
    const before = await snapshot();
    await resolve(giangA, 'REJECT').expect(404);
    expect(await snapshot()).toEqual(before);
  });

  it('checks team capacity without partially accepting an applicant', async () => {
    await database.team.update({ where: { id: teamA }, data: { targetTeamSize: 2 } });
    await resolve(giangA, 'ACCEPT').expect(200);
    const other = await createApplication(postA2, ID.users.dat);
    const before = await snapshot();
    const response = await resolve(other, 'ACCEPT').expect(409);
    expect(response.body.code).toBe('TEAM_CAPACITY_EXCEEDED');
    expect(await snapshot()).toEqual(before);
  });

  it('checks existing membership without changing any recorded state', async () => {
    // A separate active captain membership models a pre-existing team for this applicant.
    await database.team.create({
      data: {
        competitionId,
        name: 'Existing team',
        targetTeamSize: 2,
        memberships: { create: { userId: ID.users.giang, role: 'CAPTAIN' } },
      },
    });
    const before = await snapshot();
    const response = await resolve(giangA, 'ACCEPT').expect(409);
    expect(response.body.code).toBe('ALREADY_IN_TEAM');
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    {},
    { decision: 'WITHDRAW' },
    { decision: null },
    { decision: 1 },
    { decision: 'ACCEPT', extra: true },
    [],
  ])('validates decision JSON: %j', async (body) => {
    const before = await snapshot();
    const response = await request(app!.getHttpServer())
      .post(`/v1/applications/${giangA}/decision`)
      .set('Authorization', 'Bearer captain')
      .send(body)
      .expect(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(await snapshot()).toEqual(before);
  });

  it('rejects a missing decision body without writing', async () => {
    const before = await snapshot();
    const response = await request(app!.getHttpServer())
      .post(`/v1/applications/${giangA}/decision`)
      .set('Authorization', 'Bearer captain')
      .expect(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(await snapshot()).toEqual(before);
  });

  it.each(['ACCEPT', 'REJECT', 'WITHDRAW'] as const)(
    'rolls back %s and all side effects if notification writing fails',
    async (action) => {
      const type = {
        ACCEPT: 'APPLICATION_ACCEPTED',
        REJECT: 'APPLICATION_REJECTED',
        WITHDRAW: 'APPLICATION_WITHDRAWN',
      }[action];
      await database.$executeRawUnsafe(`
        CREATE FUNCTION fail_resolution_notification() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.type::text = '${type}' THEN RAISE EXCEPTION 'injected resolution failure'; END IF;
          RETURN NEW;
        END; $$;
      `);
      await database.$executeRawUnsafe(`
        CREATE TRIGGER fail_resolution_notification BEFORE INSERT ON notification
        FOR EACH ROW EXECUTE FUNCTION fail_resolution_notification()
      `);
      const before = await snapshot();
      try {
        await resolve(giangA, action, action === 'WITHDRAW' ? 'applicant' : 'captain').expect(500);
        expect(await snapshot()).toEqual(before);
      } finally {
        await database.$executeRawUnsafe(
          'DROP TRIGGER fail_resolution_notification ON notification',
        );
        await database.$executeRawUnsafe('DROP FUNCTION fail_resolution_notification()');
      }
      await resolve(giangA, action, action === 'WITHDRAW' ? 'applicant' : 'captain').expect(200);
    },
  );

  it('serializes two applicants competing for the last seat', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [competitionId],
    );
    const pending = Promise.all([
      resolve(giangA, 'ACCEPT').then((r) => r),
      resolve(anA, 'ACCEPT').then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'FROM competition');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = responses.find(({ status }) => status === 200)!;
      const loserId = winner.body.id === giangA ? anA : giangA;
      await assertClosed(loserId, 'POST_FILLED');
      expect(responses.find(({ status }) => status === 409)!.body.code).toBe(
        'APPLICATION_NOT_PENDING',
      );
      expect(
        await database.teamMembership.count({
          where: { teamId: teamA, role: 'MEMBER', endedAt: null },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('serializes two teams accepting the same applicant', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [competitionId],
    );
    const pending = Promise.all([
      resolve(giangA, 'ACCEPT').then((r) => r),
      resolve(giangB, 'ACCEPT', 'captain-b').then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'FROM competition');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = responses.find(({ status }) => status === 200)!;
      await assertClosed(winner.body.id === giangA ? giangB : giangA, 'ALREADY_IN_TEAM');
      expect(
        await database.teamMembership.count({
          where: { userId: ID.users.giang, competitionId, endedAt: null },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it.each(['ACCEPT', 'REJECT', 'WITHDRAW'] as const)(
    'replays simultaneous identical %s requests without duplicating effects',
    async (action) => {
      const token = action === 'WITHDRAW' ? 'applicant' : 'captain';
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [competitionId],
      );
      const pending = Promise.all([
        resolve(giangA, action, token).then((r) => r),
        resolve(giangA, action, token).then((r) => r),
      ]);
      try {
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        const responses = await pending;
        expect(responses.map(({ status }) => status)).toEqual([200, 200]);
        expect(responses[0]!.body).toEqual(responses[1]!.body);
        expect(await database.notification.count({ where: { applicationId: giangA } })).toBe(1);
        expect(await database.teamMembership.count({ where: { applicationId: giangA } })).toBe(
          action === 'ACCEPT' ? 1 : 0,
        );
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await pending;
      }
    },
  );

  it.each([true, false])(
    'serializes withdrawal and acceptance: withdrawalFirst=%s',
    async (withdrawalFirst) => {
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [competitionId],
      );
      const withdraw = () => resolve(giangA, 'WITHDRAW', 'applicant');
      const accept = () => resolve(giangA, 'ACCEPT');
      const first = (withdrawalFirst ? withdraw() : accept()).then((r) => r);
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        second = (withdrawalFirst ? accept() : withdraw()).then((r) => r);
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        expect((await first).status).toBe(200);
        const response = await second;
        expect(response.status).toBe(409);
        expect(response.body.code).toBe('APPLICATION_NOT_PENDING');
        expect(await database.teamMembership.count({ where: { applicationId: giangA } })).toBe(
          withdrawalFirst ? 0 : 1,
        );
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it('accepts different applicants on different teams without cross-application deadlocks', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [competitionId],
    );
    const pending = Promise.all([
      resolve(giangA, 'ACCEPT').then((response) => response),
      resolve(anB, 'ACCEPT', 'captain-b').then((response) => response),
    ]);
    try {
      await waitForLockWaiters(2, 'FROM competition');
      await lock.query('COMMIT');
      expect((await pending).map(({ status }) => status)).toEqual([200, 200]);
      expect(
        await database.teamMembership.count({
          where: { competitionId, role: 'MEMBER', endedAt: null },
        }),
      ).toBe(2);
      expect((await database.application.findUniqueOrThrow({ where: { id: anA } })).status).toBe(
        'CLOSED',
      );
      expect((await database.application.findUniqueOrThrow({ where: { id: giangB } })).status).toBe(
        'CLOSED',
      );
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it.each([true, false])(
    'serializes ACCEPT with the applicant creating a team: acceptanceFirst=%s',
    async (acceptanceFirst) => {
      const publish = () =>
        request(app!.getHttpServer())
          .post('/v1/recruitment-posts')
          .set('Authorization', 'Bearer applicant')
          .set('Idempotency-Key', randomUUID())
          .send({
            newTeam: { name: 'Applicant’s new team', targetTeamSize: 2, competitionId },
            post: {
              role: 'Developer',
              slotsTotal: 1,
              description: 'New team fixture',
              requiredSkills: [],
              commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
              closesAt: '2027-02-01T00:00:00Z',
            },
          });
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [competitionId],
      );
      const first = (acceptanceFirst ? resolve(giangA, 'ACCEPT') : publish()).then(
        (response) => response,
      );
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        second = (acceptanceFirst ? publish() : resolve(giangA, 'ACCEPT')).then(
          (response) => response,
        );
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        expect(firstResponse.status).toBe(acceptanceFirst ? 200 : 201);
        expect(secondResponse.status).toBe(409);
        expect(secondResponse.body.code).toBe(
          acceptanceFirst ? 'ALREADY_IN_TEAM' : 'APPLICATION_NOT_PENDING',
        );
        if (!acceptanceFirst) {
          await assertClosed(giangA, 'ALREADY_IN_TEAM');
        }
        expect(
          await database.teamMembership.count({
            where: { competitionId, userId: ID.users.giang, endedAt: null },
          }),
        ).toBe(1);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it.each([true, false])(
    'serializes ACCEPT with a new application to another team: acceptanceFirst=%s',
    async (acceptanceFirst) => {
      const postId = randomUUID();
      const template = await database.recruitmentPost.findUniqueOrThrow({ where: { id: postB } });
      await database.recruitmentPost.create({ data: { ...template, id: postId } });
      const submit = () =>
        request(app!.getHttpServer())
          .post(`/v1/recruitment-posts/${postId}/applications`)
          .set('Authorization', 'Bearer applicant')
          .set('Idempotency-Key', randomUUID())
          .send({});
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [competitionId],
      );
      const first = (acceptanceFirst ? resolve(giangA, 'ACCEPT') : submit()).then(
        (response) => response,
      );
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        second = (acceptanceFirst ? submit() : resolve(giangA, 'ACCEPT')).then(
          (response) => response,
        );
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        if (acceptanceFirst) {
          expect([firstResponse.status, secondResponse.status]).toEqual([200, 409]);
          expect(secondResponse.body.code).toBe('ALREADY_IN_TEAM');
          expect(await database.application.count({ where: { postId } })).toBe(0);
        } else {
          expect([firstResponse.status, secondResponse.status]).toEqual([201, 200]);
          await assertClosed(firstResponse.body.id, 'ALREADY_IN_TEAM');
        }
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it.each([true, false])(
    'serializes ACCEPT with manually closing the post: acceptanceFirst=%s',
    async (acceptanceFirst) => {
      const close = () =>
        request(app!.getHttpServer())
          .post(`/v1/recruitment-posts/${postA}/close`)
          .set('Authorization', 'Bearer captain');
      const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamA]);
      const first = (acceptanceFirst ? resolve(giangA, 'ACCEPT') : close()).then(
        (response) => response,
      );
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM team');
        second = (acceptanceFirst ? close() : resolve(giangA, 'ACCEPT')).then(
          (response) => response,
        );
        await waitForLockWaiters(2, 'FROM team');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        expect([firstResponse.status, secondResponse.status]).toEqual([200, 409]);
        expect(secondResponse.body.code).toBe(
          acceptanceFirst ? 'POST_NOT_OPEN' : 'APPLICATION_NOT_PENDING',
        );
        if (!acceptanceFirst) {
          await assertClosed(giangA, 'POST_CLOSED');
        }
        expect(await database.teamMembership.count({ where: { applicationId: giangA } })).toBe(
          acceptanceFirst ? 1 : 0,
        );
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it.each([true, false])(
    'serializes ACCEPT with competition verification: verificationFirst=%s',
    async (verificationFirst) => {
      await moveToPending();
      const verify = () =>
        request(app!.getHttpServer())
          .patch(`/v1/admin/competitions/${pendingId}`)
          .set('Authorization', 'Bearer admin')
          .send({ action: 'VERIFY' });
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [pendingId],
      );
      const first = (verificationFirst ? verify() : resolve(giangA, 'ACCEPT')).then(
        (response) => response,
      );
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        second = (verificationFirst ? resolve(giangA, 'ACCEPT') : verify()).then(
          (response) => response,
        );
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        expect([firstResponse.status, secondResponse.status]).toEqual(
          verificationFirst ? [200, 200] : [409, 200],
        );
        if (!verificationFirst) {
          expect(firstResponse.body.code).toBe('COMPETITION_NOT_VERIFIED');
          expect(
            (await database.application.findUniqueOrThrow({ where: { id: giangA } })).status,
          ).toBe('PENDING');
          await resolve(giangA, 'ACCEPT').expect(200);
        }
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it.each([true, false])(
    'serializes withdrawal with admin rejection: withdrawalFirst=%s',
    async (withdrawalFirst) => {
      await moveToPending();
      const reject = () =>
        request(app!.getHttpServer())
          .patch(`/v1/admin/competitions/${pendingId}`)
          .set('Authorization', 'Bearer admin')
          .send({ action: 'REJECT', reason: 'Unverifiable source' });
      const withdraw = () => resolve(giangA, 'WITHDRAW', 'applicant');
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [pendingId],
      );
      const first = (withdrawalFirst ? withdraw() : reject()).then((response) => response);
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        second = (withdrawalFirst ? reject() : withdraw()).then((response) => response);
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        expect([firstResponse.status, secondResponse.status]).toEqual(
          withdrawalFirst ? [200, 200] : [200, 409],
        );
        if (withdrawalFirst) {
          expect(
            (await database.application.findUniqueOrThrow({ where: { id: giangA } })).status,
          ).toBe('WITHDRAWN');
        } else {
          expect(secondResponse.body.code).toBe('APPLICATION_NOT_PENDING');
          await assertClosed(giangA, 'COMPETITION_REJECTED');
        }
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it.each([false, true])(
    'rechecks destination membership after waiting on MERGE: hasMembership=%s',
    async (hasMembership) => {
      await moveToPending();
      if (hasMembership) {
        await database.team.create({
          data: {
            competitionId: destinationId,
            name: 'Destination team',
            targetTeamSize: 2,
            memberships: { create: { userId: ID.users.giang, role: 'CAPTAIN' } },
          },
        });
      }
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [destinationId],
      );
      const merge = request(app!.getHttpServer())
        .patch(`/v1/admin/competitions/${pendingId}`)
        .set('Authorization', 'Bearer admin')
        .send({ action: 'MERGE', canonicalCompetitionId: destinationId })
        .then((response) => response);
      let resolution: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        resolution = resolve(giangA, 'ACCEPT').then((response) => response);
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        expect((await merge).status).toBe(200);
        const response = await resolution;
        expect(response.status).toBe(hasMembership ? 409 : 200);
        if (hasMembership) {
          expect(response.body.code).toBe('APPLICATION_NOT_PENDING');
          await assertClosed(giangA, 'ALREADY_IN_TEAM');
        } else {
          expect(response.body.post.competition.id).toBe(destinationId);
          expect(
            await database.teamMembership.findUniqueOrThrow({ where: { applicationId: giangA } }),
          ).toMatchObject({ competitionId: destinationId, teamId: teamA });
        }
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await merge;
        await resolution;
      }
    },
  );

  it('rolls back ACCEPT even if a later affected-application notification fails', async () => {
    await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_affected_notification() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.application_id = '${anA}'::uuid AND NEW.type = 'APPLICATION_CLOSED'
        THEN RAISE EXCEPTION 'injected closure failure'; END IF;
        RETURN NEW;
      END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_affected_notification BEFORE INSERT ON notification
      FOR EACH ROW EXECUTE FUNCTION fail_affected_notification()
    `);
    const before = await snapshot();
    try {
      await resolve(giangA, 'ACCEPT').expect(500);
      expect(await snapshot()).toEqual(before);
    } finally {
      await database.$executeRawUnsafe('DROP TRIGGER fail_affected_notification ON notification');
      await database.$executeRawUnsafe('DROP FUNCTION fail_affected_notification()');
    }
    await resolve(giangA, 'ACCEPT').expect(200);
  });

  it('rechecks captain permission after waiting for a team lock', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamA]);
    const pending = resolve(giangA, 'REJECT').then((response) => response);
    try {
      await waitForLockWaiters(1, 'FROM team t');
      await lock.query(
        'UPDATE team_membership SET ended_at = $1 WHERE team_id = $2 AND role = $3',
        [now, teamA, 'CAPTAIN'],
      );
      await lock.query('COMMIT');
      expect((await pending).status).toBe(404);
      expect((await database.application.findUniqueOrThrow({ where: { id: giangA } })).status).toBe(
        'PENDING',
      );
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('replays ACCEPT without restoring an ended historical membership', async () => {
    await resolve(giangA, 'ACCEPT').expect(200);
    await database.teamMembership.update({
      where: { applicationId: giangA },
      data: { endedAt: now },
    });
    const before = await snapshot();
    await resolve(giangA, 'ACCEPT').expect(200);
    expect(await snapshot()).toEqual(before);
    await get(`/v1/conversations/${conversationA}`).expect(404);
  });

  it.each([
    {
      kind: 'team',
      sql: 'SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE',
      id: teamA,
      queryFragment: 'FROM team t',
    },
    {
      kind: 'applicant profile',
      sql: 'SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE',
      id: ID.users.giang,
      queryFragment: 'FROM user_profile',
    },
    {
      kind: 'post',
      sql: 'SELECT post_id FROM recruitment_post WHERE post_id = $1 FOR UPDATE',
      id: postA,
      queryFragment: 'FROM recruitment_post p',
    },
  ])(
    'rechecks the deadline reached while waiting for the $kind lock',
    async ({ sql, id, queryFragment }) => {
      const deadline = new Date(now.getTime() + 1000);
      await database.recruitmentPost.update({ where: { id: postA }, data: { closesAt: deadline } });
      const lock = await blocker(sql, [id]);
      const pending = resolve(giangA, 'ACCEPT').then((r) => r);
      try {
        await waitForLockWaiters(1, queryFragment);
        vi.setSystemTime(deadline);
        await lock.query('COMMIT');
        const response = await pending;
        expect(response.status).toBe(409);
        expect(response.body.code).toBe('APPLICATION_NOT_PENDING');
        await assertClosed(giangA, 'POST_EXPIRED', deadline);
        await assertClosed(anA, 'POST_EXPIRED', deadline);
        expect(await database.teamMembership.count({ where: { applicationId: giangA } })).toBe(0);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await pending;
      }
    },
  );
});
