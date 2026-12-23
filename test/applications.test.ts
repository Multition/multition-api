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
const sourceId = '89000000-0000-4000-8000-000000000001';
const canonicalId = '89000000-0000-4000-8000-000000000002';
const teamId = '8a000000-0000-4000-8000-000000000001';
const postIds = Array.from(
  { length: 6 },
  (_, index) => `8b000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const cvId = '8c000000-0000-4000-8000-000000000001';
const retiredCvId = '8c000000-0000-4000-8000-000000000002';
const otherCvId = '8c000000-0000-4000-8000-000000000003';
const sourceUrl = 'https://example.org/application-source';
const expiredAt = new Date(now.getTime() - 1000);
const unprofiledId = randomUUID();
const postPath = (id = postIds[0]!) => `/v1/recruitment-posts/${id}/applications`;
const detailPath = (id: string) => `/v1/applications/${id}`;

describe.runIf(Boolean(databaseUrl))('application submission and tracking over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let isolatedUrl: string;
  let createdDatabase = false;
  let ownApplicationId: string;
  let expiredApplicationId: string;
  const databaseName = `multition_applications_${randomUUID().replaceAll('-', '')}`;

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
        'upper-applicant': ID.users.giang.toUpperCase(),
        'other-applicant': ID.users.an,
        captain: ID.users.binh,
        former: ID.users.ha,
        member: ID.users.chi,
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
    await database.team.deleteMany({ where: { id: { notIn: Object.values(ID.teams) } } });
    await database.conversation.deleteMany({
      where: { id: { notIn: Object.values(ID.conversations) } },
    });
    await database.competition.deleteMany({
      where: { id: { notIn: Object.values(ID.competitions) } },
    });
    await database.cvDocument.deleteMany({ where: { id: { in: [cvId, retiredCvId, otherCvId] } } });
    await database.idempotencyRecord.deleteMany({});
    await database.competition.createMany({
      data: [
        {
          id: sourceId,
          title: 'Application source',
          organizerName: 'Application organizer',
          category: 'TECHNOLOGY',
          officialUrl: sourceUrl,
          normalizedOfficialUrl: sourceUrl,
          minTeamSize: 2,
          maxTeamSize: 5,
        },
        {
          id: canonicalId,
          title: 'Verified destination',
          organizerName: 'Application organizer',
          category: 'TECHNOLOGY',
          officialUrl: `${sourceUrl}/verified`,
          normalizedOfficialUrl: `${sourceUrl}/verified`,
          verificationStatus: 'VERIFIED',
          minTeamSize: 2,
          maxTeamSize: 5,
        },
      ],
    });
    await database.team.create({
      data: {
        id: teamId,
        competitionId: sourceId,
        name: 'Application team',
        targetTeamSize: 4,
        memberships: {
          create: [
            {
              userId: ID.users.binh,
              role: 'CAPTAIN',
              joinedAt: new Date(now.getTime() - 7 * 86_400_000),
            },
            {
              userId: ID.users.ha,
              role: 'CAPTAIN',
              joinedAt: new Date(now.getTime() - 9 * 86_400_000),
              endedAt: new Date(now.getTime() - 8 * 86_400_000),
            },
          ],
        },
      },
    });
    const statuses = ['OPEN', 'OPEN', 'CLOSED', 'FILLED', 'OPEN', 'OPEN'] as const;
    await database.recruitmentPost.createMany({
      data: postIds.map((id, index) => ({
        id,
        teamId,
        role: `Application role ${index + 1}`,
        description: 'Application fixture',
        status: statuses[index]!,
        slotsTotal: 1,
        slotsFilled: index === 3 ? 1 : 0,
        closesAt: index === 1 ? expiredAt : new Date('2027-02-01T00:00:00Z'),
        commitmentMode: 'ONLINE' as const,
        minHoursPerWeek: 1,
        maxHoursPerWeek: 2,
        createdAt: new Date(now.getTime() - 4 * 86_400_000),
      })),
    });
    await database.cvDocument.createMany({
      data: [
        { id: cvId, userId: ID.users.giang, retiredAt: null },
        {
          id: retiredCvId,
          userId: ID.users.giang,
          retiredAt: new Date(now.getTime() - 86_400_000),
        },
        { id: otherCvId, userId: ID.users.linh, retiredAt: null },
      ].map((cv) => ({
        ...cv,
        objectKey: `private/${cv.id}.pdf`,
        fileName: 'private-cv.pdf',
        sizeBytes: 1000,
        uploadedAt: new Date(now.getTime() - 7 * 86_400_000),
      })),
    });
    ownApplicationId = (await createApplication(postIds[4]!, ID.users.giang, 'PENDING', cvId)).id;
    await createApplication(postIds[2]!, ID.users.giang, 'WITHDRAWN');
    expiredApplicationId = (await createApplication(postIds[1]!, ID.users.giang, 'PENDING', cvId))
      .id;
    await createApplication(postIds[1]!, ID.users.an, 'PENDING', ID.cvs.anCurrent);
    await createApplication(postIds[0]!, ID.users.linh);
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

  function createApplication(
    postId: string,
    applicantId: string,
    status: ApplicationStatus = 'PENDING',
    sharedCvId: string | null = null,
  ) {
    return database.application.create({
      data: {
        postId,
        applicantId,
        status,
        cvId: sharedCvId,
        closedReason: status === 'CLOSED' ? 'POST_CLOSED' : null,
        createdAt: new Date(now.getTime() - 3 * 86_400_000),
        resolvedAt: status === 'PENDING' ? null : new Date(now.getTime() - 2 * 86_400_000),
      },
    });
  }

  function submit(
    body: object = {},
    id = postIds[0]!,
    token: string | null = 'applicant',
    key: string | null = randomUUID(),
  ) {
    const call = request(app!.getHttpServer()).post(postPath(id));
    if (token !== null) {
      call.set('Authorization', `Bearer ${token}`);
    }
    if (key !== null) {
      call.set('Idempotency-Key', key);
    }
    return call.send(body);
  }

  function get(path: string, token: string | null = 'applicant') {
    const call = request(app!.getHttpServer()).get(path);
    return token === null ? call : call.set('Authorization', `Bearer ${token}`);
  }

  function publishTeam() {
    return request(app!.getHttpServer())
      .post('/v1/recruitment-posts')
      .set('Authorization', 'Bearer applicant')
      .set('Idempotency-Key', randomUUID())
      .send({
        newTeam: {
          name: 'New applicant team',
          targetTeamSize: 3,
          competitionProposal: {
            title: 'Application source',
            organizerName: 'Application organizer',
            category: 'TECHNOLOGY',
            officialUrl: sourceUrl,
          },
        },
        post: {
          role: 'New role',
          slotsTotal: 1,
          description: 'New applicant team post',
          requiredSkills: [],
          commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
          closesAt: '2027-02-01T00:00:00Z',
        },
      });
  }

  function closePost() {
    return request(app!.getHttpServer())
      .post(`/v1/recruitment-posts/${postIds[0]}/close`)
      .set('Authorization', 'Bearer captain');
  }

  async function snapshot() {
    return {
      applications: await database.application.findMany({ orderBy: { id: 'asc' } }),
      posts: await database.recruitmentPost.findMany({ orderBy: { id: 'asc' } }),
      notifications: await database.notification.findMany({ orderBy: { id: 'asc' } }),
      keys: await database.idempotencyRecord.findMany({
        orderBy: [{ userId: 'asc' }, { key: 'asc' }],
      }),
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
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await admin!.query<{ count: string }>(
        `SELECT count(*) FROM pg_stat_activity
         WHERE datname = $1 AND wait_event_type = 'Lock' AND query LIKE $2`,
        [databaseName, `%${fragment}%`],
      );
      if (Number(result.rows[0]!.count) >= count) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Expected ${count} blocked transactions matching ${fragment}`);
  }

  it('requires authentication and onboarding on all four endpoints', async () => {
    const calls = [
      (token: string | null) => submit({}, postIds[0]!, token),
      (token: string | null) => get(postPath(), token),
      (token: string | null) => get('/v1/me/applications', token),
      (token: string | null) => get(detailPath(ownApplicationId), token),
    ];
    for (const call of calls) {
      const unauthenticated = await call(null).expect(401).expect('WWW-Authenticate', 'Bearer');
      expect(unauthenticated.body.code).toBe('UNAUTHENTICATED');
      await call('invalid').expect(401);
      const missingProfile = await call('unprofiled').expect(403);
      expect(missingProfile.body.code).toBe('PROFILE_REQUIRED');
    }
  });

  it('submits to a pending competition without reserving another seat or creating a membership', async () => {
    const before = await snapshot();
    const members = await database.teamMembership.count();
    const response = await submit({ message: '  I can help with the backend.  ' })
      .expect(201)
      .expect('Cache-Control', 'no-store');
    expect(response.headers.location).toBe(detailPath(response.body.id));
    expect(response.body).toMatchObject({
      applicant: { id: ID.users.giang },
      post: {
        id: postIds[0],
        competition: { id: sourceId, verificationStatus: 'PENDING_VERIFICATION' },
      },
      status: 'PENDING',
      closedReason: null,
      message: 'I can help with the backend.',
      cvShared: false,
      canDownloadCv: false,
      resolvedAt: null,
      createdAt: now.toISOString(),
    });
    expect((await snapshot()).posts).toEqual(before.posts);
    expect(await database.teamMembership.count()).toBe(members);
    expect(
      await database.notification.findMany({ where: { applicationId: response.body.id } }),
    ).toMatchObject([
      { type: 'APPLICATION_SUBMITTED', recipientId: ID.users.binh, actorId: ID.users.giang },
    ]);
    const inbox = await get('/v1/notifications', 'captain').expect(200);
    expect(inbox.body.items).toContainEqual(
      expect.objectContaining({
        type: 'APPLICATION_SUBMITTED',
        target: { kind: 'APPLICATION', id: response.body.id },
      }),
    );
    const detail = await get(`/v1/recruitment-posts/${postIds[0]}`).expect(200);
    expect(detail.body.viewer).toEqual({
      applicationId: response.body.id,
      applyBlockedReason: 'APPLICATION_EXISTS',
    });
  });

  it.each([{}, { message: '' }, { message: '   ' }, { message: null }, { cvId: null }])(
    'supports optional notes and explicit absence of CV consent: %j',
    async (body) => {
      const response = await submit(body).expect(201);
      expect(response.body).toMatchObject({ message: null, cvShared: false, canDownloadCv: false });
    },
  );

  it('accepts Unicode at the 1000-code-point boundary', async () => {
    const message = '🚀'.repeat(1000);
    const response = await submit({ message }).expect(201);
    expect(response.body.message).toBe(message);
  });

  it('shares only the selected active CV and never exposes private storage metadata', async () => {
    const response = await submit({ cvId }).expect(201);
    const owner = await get(detailPath(response.body.id)).expect(200);
    const captain = await get(detailPath(response.body.id), 'captain').expect(200);
    expect(owner.body).toMatchObject({ cvShared: true, canDownloadCv: true });
    expect(captain.body).toMatchObject({ cvShared: true, canDownloadCv: true });
    for (const body of [response.body, owner.body, captain.body]) {
      expect(Object.keys(body).sort()).toEqual(
        [
          'id',
          'post',
          'applicant',
          'status',
          'closedReason',
          'message',
          'cvShared',
          'canDownloadCv',
          'membershipEndedAt',
          'createdAt',
          'resolvedAt',
        ].sort(),
      );
      expect(JSON.stringify(body)).not.toContain('private/');
      expect(JSON.stringify(body)).not.toContain('private-cv.pdf');
    }
    expect(
      (await database.application.findUniqueOrThrow({ where: { id: response.body.id } })).cvId,
    ).toBe(cvId);
  });

  it.each([retiredCvId, otherCvId, randomUUID()])(
    'rejects a CV that is not the caller’s active file: %s',
    async (id) => {
      const before = await snapshot();
      const response = await submit({ cvId: id }).expect(409);
      expect(response.body.code).toBe('CV_NOT_CURRENT');
      expect(response.body).not.toHaveProperty('resource');
      expect(await snapshot()).toEqual(before);
    },
  );

  it('hides private applications from outsiders, former captains, ordinary members and administrators', async () => {
    for (const token of ['other-applicant', 'former', 'member', 'admin']) {
      const response = await get(detailPath(ownApplicationId), token).expect(404);
      expect(response.body.code).toBe('NOT_FOUND');
    }
    await get(detailPath(ownApplicationId)).expect(200);
    await get(detailPath(ownApplicationId), 'captain').expect(200);
    for (const token of ['applicant', 'former', 'member', 'admin']) {
      const response = await get(postPath(postIds[4]!), token).expect(403);
      expect(response.body.code).toBe('FORBIDDEN');
    }
    await get(`/v1/recruitment-posts/${ID.posts.novaMobileOpen}/applications`, 'member').expect(
      403,
    );
  });

  it('lists only the caller’s applications and rechecks the current captain on every request', async () => {
    const mine = await get('/v1/me/applications').expect(200);
    expect(mine.body.items).toHaveLength(5);
    expect(
      mine.body.items.every(
        (item: { applicant: { id: string } }) => item.applicant.id === ID.users.giang,
      ),
    ).toBe(true);
    await database.teamMembership.updateMany({
      where: { teamId, userId: ID.users.binh, endedAt: null },
      data: { endedAt: now },
    });
    await get(detailPath(ownApplicationId), 'captain').expect(404);
    await get(postPath(postIds[4]!), 'captain').expect(403);
    await get(detailPath(ownApplicationId)).expect(200);
  });

  it('projects expiration for detail and status filters without writing during reads', async () => {
    const before = await snapshot();
    const owner = await get(detailPath(expiredApplicationId)).expect(200);
    const captain = await get(detailPath(expiredApplicationId), 'captain').expect(200);
    expect(owner.body).toMatchObject({
      status: 'CLOSED',
      closedReason: 'POST_EXPIRED',
      resolvedAt: expiredAt.toISOString(),
      cvShared: true,
      canDownloadCv: true,
    });
    expect(captain.body.canDownloadCv).toBe(false);
    const closed = await get('/v1/me/applications?status=CLOSED').expect(200);
    expect(closed.body.items.map((item: { id: string }) => item.id)).toEqual([
      expiredApplicationId,
      ID.applications.giangToSaoMaiClosed,
    ]);
    const pending = await get('/v1/me/applications?status=PENDING').expect(200);
    expect(pending.body.items.map((item: { id: string }) => item.id)).toEqual([
      ownApplicationId,
      ID.applications.giangToNovaMobilePending,
    ]);
    const incoming = await get(`${postPath(postIds[1]!)}?status=CLOSED`, 'captain').expect(200);
    expect(incoming.body.items).toHaveLength(2);
    expect(
      (await get(`${postPath(postIds[1]!)}?status=PENDING`, 'captain').expect(200)).body.items,
    ).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it.each(['ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CLOSED'] as const)(
    'preserves historical decisions and limits captain CV access after %s',
    async (status) => {
      await database.application.update({
        where: { id: ownApplicationId },
        data: { status, closedReason: status === 'CLOSED' ? 'POST_CLOSED' : null, resolvedAt: now },
      });
      const owner = await get(detailPath(ownApplicationId)).expect(200);
      const captain = await get(detailPath(ownApplicationId), 'captain').expect(200);
      expect(owner.body).toMatchObject({ status, cvShared: true, canDownloadCv: true });
      expect(captain.body).toMatchObject({ status, cvShared: true, canDownloadCv: false });
    },
  );

  it('removes effective CV consent after retirement or explicit revocation', async () => {
    await database.cvDocument.update({ where: { id: cvId }, data: { retiredAt: now } });
    const retired = await get(detailPath(ownApplicationId)).expect(200);
    expect(retired.body).toMatchObject({ cvShared: false, canDownloadCv: false });
    await database.cvDocument.update({ where: { id: cvId }, data: { retiredAt: null } });
    await database.application.update({ where: { id: ownApplicationId }, data: { cvId: null } });
    const revoked = await get(detailPath(ownApplicationId), 'captain').expect(200);
    expect(revoked.body).toMatchObject({ cvShared: false, canDownloadCv: false });
  });

  it('gives duplicate history priority over membership and closed-post failures', async () => {
    await database.team.create({
      data: {
        competitionId: sourceId,
        name: 'Applicant’s team',
        targetTeamSize: 3,
        memberships: { create: { userId: ID.users.giang, role: 'CAPTAIN' } },
      },
    });
    await database.recruitmentPost.update({
      where: { id: postIds[4]! },
      data: { status: 'CLOSED' },
    });
    const duplicate = await submit({}, postIds[4]!).expect(409);
    expect(duplicate.body).toMatchObject({
      code: 'APPLICATION_EXISTS',
      resource: { kind: 'APPLICATION', id: ownApplicationId },
    });
    const membership = await submit({}, postIds[2]!).expect(409);
    expect(membership.body.code).toBe('APPLICATION_EXISTS');
    const blocked = await submit({}).expect(409);
    expect(blocked.body.code).toBe('ALREADY_IN_TEAM');
    const captain = await submit({}, postIds[0]!, 'captain').expect(409);
    expect(captain.body.code).toBe('ALREADY_IN_TEAM');
  });

  it('rejects new applications on manually closed and filled posts', async () => {
    for (const id of [postIds[2]!, postIds[3]!]) {
      const response = await submit({}, id, 'other-applicant').expect(409);
      expect(response.body.code).toBe('POST_NOT_OPEN');
    }
  });

  it('commits expiration and notifications on failed submission without storing a successful retry record', async () => {
    const key = randomUUID();
    const response = await submit({}, postIds[1]!, 'member', key).expect(409);
    expect(response.body.code).toBe('POST_NOT_OPEN');
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postIds[1]! } })).status,
    ).toBe('EXPIRED');
    const applications = await database.application.findMany({ where: { postId: postIds[1]! } });
    for (const application of applications) {
      expect(application).toMatchObject({
        status: 'CLOSED',
        closedReason: 'POST_EXPIRED',
        resolvedAt: expiredAt,
      });
      expect(
        await database.notification.count({
          where: { applicationId: application.id, type: 'APPLICATION_CLOSED' },
        }),
      ).toBe(1);
    }
    expect(await database.idempotencyRecord.count({ where: { key } })).toBe(0);
    await submit({}, postIds[1]!, 'member', key).expect(409);
    expect(
      await database.notification.count({
        where: {
          applicationId: { in: applications.map(({ id }) => id) },
          type: 'APPLICATION_CLOSED',
        },
      }),
    ).toBe(applications.length);
  });

  it('replays original JSON without duplicating the application or notification', async () => {
    const key = randomUUID();
    const body = { message: '  Hello  ', cvId };
    const first = await submit(body, postIds[0]!, 'applicant', key).expect(201);
    const before = await snapshot();
    const replay = await submit(
      { cvId, message: body.message },
      postIds[0]!,
      'applicant',
      key,
    ).expect(200);
    expect(replay.body).toEqual(first.body);
    expect(replay.headers.location).toBeUndefined();
    expect(await snapshot()).toEqual(before);
    const changed = await submit({ message: 'Hello', cvId }, postIds[0]!, 'applicant', key).expect(
      409,
    );
    expect(changed.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const newKey = await submit(body).expect(409);
    expect(newKey.body).toMatchObject({
      code: 'APPLICATION_EXISTS',
      resource: { id: first.body.id },
    });
  });

  it('replays the current resolved application and current CV state', async () => {
    const key = randomUUID();
    const created = await submit({ cvId }, postIds[0]!, 'applicant', key).expect(201);
    await closePost().expect(200);
    const replay = await submit({ cvId }, postIds[0]!, 'applicant', key).expect(200);
    expect(replay.body).toMatchObject({
      id: created.body.id,
      status: 'CLOSED',
      closedReason: 'POST_CLOSED',
      canDownloadCv: true,
    });
    await database.cvDocument.update({ where: { id: cvId }, data: { retiredAt: now } });
    const retired = await submit({ cvId }, postIds[0]!, 'applicant', key).expect(200);
    expect(retired.body).toMatchObject({
      id: created.body.id,
      cvShared: false,
      canDownloadCv: false,
    });
  });

  it('normalizes UUID casing for resource access and retry scopes', async () => {
    const key = randomUUID();
    const created = await submit({}, postIds[0]!.toUpperCase(), 'upper-applicant', key).expect(201);
    const replay = await submit({}, postIds[0]!, 'applicant', key).expect(200);
    expect(replay.body.id).toBe(created.body.id);
    await get(detailPath(created.body.id.toUpperCase()), 'upper-applicant').expect(200);
  });

  it.each([null, '', 'not-a-uuid'])('requires a valid idempotency key: %s', async (key) => {
    const response = await submit({}, postIds[0]!, 'applicant', key).expect(400);
    expect(response.body.code).toBe('INVALID_REQUEST');
  });

  it.each([
    [],
    { unexpected: true },
    { message: 12 },
    { message: [] },
    { message: '\0' },
    { message: '🚀'.repeat(1001) },
    { cvId: 'invalid' },
    { cvId: false },
  ])('validates submission fields without writing: %j', async (body) => {
    const before = await snapshot();
    const response = await submit(body).expect(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(await snapshot()).toEqual(before);
  });

  it('requires an explicit JSON object and distinguishes malformed IDs from missing resources', async () => {
    await request(app!.getHttpServer())
      .post(postPath())
      .set('Authorization', 'Bearer applicant')
      .set('Idempotency-Key', randomUUID())
      .expect(422);
    const malformed = await submit({}, 'invalid').expect(400);
    expect(malformed.body.code).toBe('INVALID_REQUEST');
    await submit({}, randomUUID()).expect(404);
    await get(postPath(randomUUID()), 'captain').expect(404);
    await get(detailPath(randomUUID())).expect(404);
    await get('/v1/applications/invalid').expect(400);
  });

  it.each(['limit=0', 'limit=51', 'limit=abc', 'status=OTHER', 'extra=true', 'limit=1&limit=2'])(
    'validates list queries: %s',
    async (query) => {
      for (const [path, token] of [
        ['/v1/me/applications', 'applicant'],
        [postPath(), 'captain'],
      ]) {
        const response = await get(`${path}?${query}`, token).expect(422);
        expect(response.body.code).toBe('VALIDATION_FAILED');
      }
    },
  );

  it('pages equal submission timestamps by descending ID with default and maximum page sizes', async () => {
    const ids = Array.from(
      { length: 53 },
      (_, index) => `8e000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    );
    await database.recruitmentPost.createMany({
      data: ids.map((id) => ({
        id,
        teamId,
        role: 'Historical role',
        description: 'Pagination fixture',
        slotsTotal: 1,
        status: 'CLOSED',
        commitmentMode: 'ONLINE',
        minHoursPerWeek: 1,
        maxHoursPerWeek: 2,
        closesAt: now,
        createdAt: new Date(now.getTime() - 86_400_000),
      })),
    });
    await database.application.createMany({
      data: ids.map((id, index) => ({
        id,
        postId: id,
        applicantId: ID.users.giang,
        status: 'WITHDRAWN',
        createdAt: new Date(now.getTime() - 10000 + Math.floor(index / 2)),
        resolvedAt: now,
      })),
    });
    const first = await get('/v1/me/applications').expect(200);
    expect(first.body.items.map((item: { id: string }) => item.id)).toEqual(
      [...ids].reverse().slice(0, 20),
    );
    const large = await get('/v1/me/applications?limit=50').expect(200);
    expect(large.body.items).toHaveLength(50);
    const last = await get(`/v1/me/applications?limit=50&cursor=${large.body.nextCursor}`).expect(
      200,
    );
    expect(last.body.items).toHaveLength(8);
    expect(last.body.nextCursor).toBeNull();
    const all = [...large.body.items, ...last.body.items].map((item: { id: string }) => item.id);
    expect(new Set(all).size).toBe(58);
  });

  it('scopes cursors to the caller, list, status, post and limit', async () => {
    const first = await get('/v1/me/applications?limit=1').expect(200);
    const cursor: string = first.body.nextCursor;
    for (const call of [
      get(`/v1/me/applications?limit=1&cursor=${cursor}`, 'other-applicant'),
      get(`/v1/me/applications?limit=2&cursor=${cursor}`),
      get(`/v1/me/applications?limit=1&status=PENDING&cursor=${cursor}`),
      get(`${postPath()}?limit=1&cursor=${cursor}`, 'captain'),
      get('/v1/me/applications?cursor=invalid'),
    ]) {
      const response = await call.expect(400);
      expect(response.body.code).toBe('INVALID_CURSOR');
    }
    const incoming = await get(`${postPath(postIds[1]!)}?limit=1`, 'captain').expect(200);
    const changedPost = await get(
      `${postPath()}?limit=1&cursor=${incoming.body.nextCursor}`,
      'captain',
    ).expect(400);
    expect(changedPost.body.code).toBe('INVALID_CURSOR');
  });

  it('serializes duplicate submissions with different keys', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const pending = Promise.all([submit().then((r) => r), submit().then((r) => r)]);
    try {
      await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      const created = responses.find(({ status }) => status === 201)!;
      expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
        code: 'APPLICATION_EXISTS',
        resource: { kind: 'APPLICATION', id: created.body.id },
      });
      expect(
        await database.notification.count({
          where: { applicationId: created.body.id, type: 'APPLICATION_SUBMITTED' },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('returns REQUEST_IN_PROGRESS for an in-flight duplicate and permits replay after commit', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const key = randomUUID();
    const pending = submit({}, postIds[0]!, 'applicant', key).then((r) => r);
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
      const duplicate = await submit({}, postIds[0]!, 'applicant', key).expect(409);
      expect(duplicate.body.code).toBe('REQUEST_IN_PROGRESS');
      await lock.query('COMMIT');
      expect((await pending).status).toBe(201);
      await submit({}, postIds[0]!, 'applicant', key).expect(200);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('locks role and seats against edits once the first submission commits', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    // Use an untouched post: the main fixture already has an application from another applicant.
    const submission = submit({}, postIds[5]!).then((r) => r);
    let edit: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
      edit = request(app!.getHttpServer())
        .patch(`/v1/recruitment-posts/${postIds[5]}`)
        .set('Authorization', 'Bearer captain')
        .send({ role: 'Changed role' })
        .then((r) => r);
      await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id');
      await lock.query('COMMIT');
      expect((await submission).status).toBe(201);
      const response = await edit;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('POST_FIELDS_LOCKED');
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await submission;
      await edit;
    }
  });

  it.each([true, false])(
    'serializes submission and manual closure: submissionFirst=%s',
    async (submissionFirst) => {
      const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
        teamId,
      ]);
      const first = (submissionFirst ? submit() : closePost()).then((r) => r);
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
        second = (submissionFirst ? closePost() : submit()).then((r) => r);
        await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        if (submissionFirst) {
          expect([firstResponse.status, secondResponse.status]).toEqual([201, 200]);
          expect(
            (await database.application.findUniqueOrThrow({ where: { id: firstResponse.body.id } }))
              .closedReason,
          ).toBe('POST_CLOSED');
        } else {
          expect([firstResponse.status, secondResponse.status]).toEqual([200, 409]);
          expect(secondResponse.body.code).toBe('POST_NOT_OPEN');
        }
        expect(
          await database.application.count({ where: { postId: postIds[0]!, status: 'PENDING' } }),
        ).toBe(0);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it.each([true, false])(
    'serializes submission with the applicant creating a team: submissionFirst=%s',
    async (submissionFirst) => {
      const lock = await blocker(
        'SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE',
        [ID.users.giang],
      );
      const first = (submissionFirst ? submit() : publishTeam()).then((r) => r);
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FOR NO KEY UPDATE');
        second = (submissionFirst ? publishTeam() : submit()).then((r) => r);
        await waitForLockWaiters(2, 'FOR NO KEY UPDATE');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        if (submissionFirst) {
          expect([firstResponse.status, secondResponse.status]).toEqual([201, 201]);
          expect(
            await database.application.findUniqueOrThrow({ where: { id: firstResponse.body.id } }),
          ).toMatchObject({
            status: 'CLOSED',
            closedReason: 'ALREADY_IN_TEAM',
          });
        } else {
          expect([firstResponse.status, secondResponse.status]).toEqual([201, 409]);
          expect(secondResponse.body.code).toBe('ALREADY_IN_TEAM');
        }
        expect(
          await database.teamMembership.count({
            where: { userId: ID.users.giang, competitionId: sourceId, endedAt: null },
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

  it.each([false, true])(
    'rechecks the destination competition after waiting on MERGE: hasDestinationMembership=%s',
    async (hasMembership) => {
      if (hasMembership) {
        await database.team.create({
          data: {
            competitionId: canonicalId,
            name: 'Destination applicant team',
            targetTeamSize: 3,
            memberships: { create: { userId: ID.users.giang, role: 'CAPTAIN' } },
          },
        });
      }
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [canonicalId],
      );
      const moderation = request(app!.getHttpServer())
        .patch(`/v1/admin/competitions/${sourceId}`)
        .set('Authorization', 'Bearer admin')
        .send({ action: 'MERGE', canonicalCompetitionId: canonicalId })
        .then((r) => r);
      let submission: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        submission = submit().then((r) => r);
        await waitForLockWaiters(1, 'FOR SHARE');
        await lock.query('COMMIT');
        expect((await moderation).status).toBe(200);
        const response = await submission;
        if (hasMembership) {
          expect(response.status).toBe(409);
          expect(response.body.code).toBe('ALREADY_IN_TEAM');
        } else {
          expect(response.status).toBe(201);
          expect(response.body.post.competition.id).toBe(canonicalId);
        }
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await moderation;
        await submission;
      }
    },
  );

  it.each([true, false])(
    'serializes submission with competition rejection: submissionFirst=%s',
    async (submissionFirst) => {
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [sourceId],
      );
      const rejection = () =>
        request(app!.getHttpServer())
          .patch(`/v1/admin/competitions/${sourceId}`)
          .set('Authorization', 'Bearer admin')
          .send({ action: 'REJECT', reason: 'The official source cannot be verified.' });
      const first = (submissionFirst ? submit() : rejection()).then((response) => response);
      let second: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        second = (submissionFirst ? rejection() : submit()).then((response) => response);
        await waitForLockWaiters(2, 'FROM competition');
        await lock.query('COMMIT');
        const [firstResponse, secondResponse] = await Promise.all([first, second]);
        if (submissionFirst) {
          expect([firstResponse.status, secondResponse.status]).toEqual([201, 200]);
          expect(
            await database.application.findUniqueOrThrow({ where: { id: firstResponse.body.id } }),
          ).toMatchObject({ status: 'CLOSED', closedReason: 'COMPETITION_REJECTED' });
          expect(
            await database.notification.count({
              where: { applicationId: firstResponse.body.id, type: 'APPLICATION_CLOSED' },
            }),
          ).toBe(1);
        } else {
          expect([firstResponse.status, secondResponse.status]).toEqual([200, 409]);
          expect(secondResponse.body.code).toBe('POST_NOT_OPEN');
        }
        expect(
          await database.application.count({ where: { post: { teamId }, status: 'PENDING' } }),
        ).toBe(0);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await first;
        await second;
      }
    },
  );

  it('uses the deadline reached while waiting for the team lock', async () => {
    const deadline = new Date(now.getTime() + 1000);
    await database.recruitmentPost.update({
      where: { id: postIds[0]! },
      data: { closesAt: deadline },
    });
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const key = randomUUID();
    const pending = submit({}, postIds[0]!, 'applicant', key).then((response) => response);
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
      vi.setSystemTime(deadline);
      await lock.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('POST_NOT_OPEN');
      expect(
        await database.application.count({
          where: { postId: postIds[0], applicantId: ID.users.giang },
        }),
      ).toBe(0);
      expect(await database.idempotencyRecord.count({ where: { key } })).toBe(0);
      const existing = await database.application.findFirstOrThrow({
        where: { postId: postIds[0], applicantId: ID.users.linh },
      });
      expect(existing).toMatchObject({
        status: 'CLOSED',
        closedReason: 'POST_EXPIRED',
        resolvedAt: deadline,
      });
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rechecks CV retirement after waiting on the file row', async () => {
    const lock = await blocker('SELECT cv_id FROM cv_document WHERE cv_id = $1 FOR UPDATE', [cvId]);
    const key = randomUUID();
    const pending = submit({ cvId }, postIds[0]!, 'applicant', key).then((r) => r);
    try {
      await waitForLockWaiters(1, 'FROM cv_document');
      await lock.query('UPDATE cv_document SET retired_at = $1 WHERE cv_id = $2', [now, cvId]);
      await lock.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('CV_NOT_CURRENT');
      expect(await database.idempotencyRecord.count({ where: { key } })).toBe(0);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rechecks the deadline after a wait for CV validation and commits expiry only', async () => {
    const deadline = new Date(now.getTime() + 1000);
    await database.recruitmentPost.update({
      where: { id: postIds[0]! },
      data: { closesAt: deadline },
    });
    const lock = await blocker('SELECT cv_id FROM cv_document WHERE cv_id = $1 FOR UPDATE', [cvId]);
    const key = randomUUID();
    const pending = submit({ cvId }, postIds[0]!, 'applicant', key).then((r) => r);
    try {
      await waitForLockWaiters(1, 'FROM cv_document');
      vi.setSystemTime(deadline);
      await lock.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('POST_NOT_OPEN');
      expect(await database.application.findMany({ where: { postId: postIds[0]! } })).toMatchObject(
        [
          {
            applicantId: ID.users.linh,
            status: 'CLOSED',
            closedReason: 'POST_EXPIRED',
            resolvedAt: deadline,
          },
        ],
      );
      expect(await database.idempotencyRecord.count({ where: { key } })).toBe(0);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rolls back the application, notification and retry record if notification writing fails', async () => {
    const before = await snapshot();
    const key = randomUUID();
    await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_application_notification() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.type = 'APPLICATION_SUBMITTED' THEN RAISE EXCEPTION 'injected submission failure'; END IF;
        RETURN NEW;
      END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_application_notification BEFORE INSERT ON notification
      FOR EACH ROW EXECUTE FUNCTION fail_application_notification()
    `);
    try {
      await submit({}, postIds[0]!, 'applicant', key).expect(500);
      expect(await snapshot()).toEqual(before);
    } finally {
      await database.$executeRawUnsafe(
        'DROP TRIGGER fail_application_notification ON notification',
      );
      await database.$executeRawUnsafe('DROP FUNCTION fail_application_notification()');
    }
    await submit({}, postIds[0]!, 'applicant', key).expect(201);
  });

  it('documents only the implemented application endpoints alongside the merged APIs', async () => {
    const response = await get('/api-docs-json').expect(200);
    const submitOperation = response.body.paths['/v1/recruitment-posts/{postId}/applications'].post;
    expect(submitOperation.operationId).toBe('submitApplication');
    expect(submitOperation.responses['201'].headers.Location).toBeDefined();
    expect(submitOperation.responses['200']).toBeDefined();
    expect(submitOperation.parameters).toContainEqual(
      expect.objectContaining({
        in: 'header',
        name: 'Idempotency-Key',
        required: true,
      }),
    );
    expect(response.body.paths['/v1/me/applications'].get.operationId).toBe('listMyApplications');
    expect(response.body.paths['/v1/applications/{applicationId}'].get.operationId).toBe(
      'getApplication',
    );
    expect(response.body.paths['/v1/applications/{applicationId}/decision'].post.operationId).toBe(
      'decideApplication',
    );
    expect(response.body.paths['/v1/applications/{applicationId}/withdraw'].post.operationId).toBe(
      'withdrawApplication',
    );
    expect(
      response.body.paths['/v1/applications/{applicationId}/cv-download-link'].post.operationId,
    ).toBe('createApplicationCvDownloadLink');
    expect(response.body.paths['/v1/notifications'].get.operationId).toBe('listNotifications');
    expect(response.body.paths['/v1/admin/competitions/{competitionId}'].patch.operationId).toBe(
      'resolveCompetitionReview',
    );
  });
});
