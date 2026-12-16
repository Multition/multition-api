import 'reflect-metadata';
import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { seedDemoData } from '../prisma/demo-seed.js';
import type { DatabaseService } from '../src/database.service.js';

const databaseUrl = process.env.DATABASE_URL;
const listPath = '/v1/admin/competitions';
const fixtureIds = Array.from(
  { length: 52 },
  (_, index) => `76000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const teamIds = ['77000000-0000-4000-8000-000000000001', '77000000-0000-4000-8000-000000000002'];
const postIds = [
  '78000000-0000-4000-8000-000000000001',
  '78000000-0000-4000-8000-000000000002',
  '78000000-0000-4000-8000-000000000003',
];
const expectedOrder = [...fixtureIds, ID.competitions.pendingGreenIdeas];
const unprofiledAdminId = randomUUID();

describe.runIf(Boolean(databaseUrl))('administrative competition reads over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let createdDatabase = false;
  let adminPermission = true;
  const databaseName = `multition_reviews_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    createdDatabase = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${databaseName}`;
    const client = new pg.Client({ connectionString: url.href });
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

    vi.stubEnv('DATABASE_URL', url.href);
    const { createApp } = await import('../src/app.js');
    const { DatabaseService: DatabaseProvider } = await import('../src/database.service.js');
    const { SupabaseTokenVerifier } = await import('../src/auth/supabase-token-verifier.js');
    app = await createApp();
    database = app.get<DatabaseService>(DatabaseProvider);
    vi.spyOn(app.get(SupabaseTokenVerifier), 'verify').mockImplementation(async (token) => {
      const subjects: Record<string, string> = {
        admin: ID.users.an,
        'other-admin': ID.users.binh,
        member: ID.users.chi,
        'unprofiled-admin': unprofiledAdminId,
      };
      const userId = subjects[token];
      return userId
        ? { userId, canModerateCompetitions: token !== 'member' && adminPermission }
        : null;
    });
    await seedDemoData(database);
    await database.competition.createMany({
      // Reverse insertion order and pair timestamps to exercise the ID tiebreaker.
      data: fixtureIds
        .map((id, index) => ({
          id,
          title: `Review fixture ${index + 1}`,
          organizerName: 'Review organizer',
          category: 'TECHNOLOGY' as const,
          officialUrl: `https://example.org/review/${id}`,
          normalizedOfficialUrl: `https://example.org/review/${id}`,
          createdAt: new Date(Date.UTC(2020, 0, 1 + Math.floor(index / 2))),
          registrationDeadlineAt: index % 2 === 0 ? null : new Date('2019-01-01T00:00:00Z'),
        }))
        .reverse(),
    });
    for (const [index, id] of teamIds.entries()) {
      await database.team.create({
        data: {
          id,
          competitionId: fixtureIds[0]!,
          name: `Review team ${index + 1}`,
          targetTeamSize: 3,
          memberships: {
            create: { userId: index === 0 ? ID.users.an : ID.users.chi, role: 'CAPTAIN' },
          },
        },
      });
    }
    await database.recruitmentPost.createMany({
      data: postIds.map((id, index) => ({
        id,
        teamId: index === 2 ? teamIds[1]! : teamIds[0]!,
        role: `Review role ${index + 1}`,
        description: 'Review context fixture',
        slotsTotal: 1,
        commitmentMode: 'ONLINE' as const,
        minHoursPerWeek: 1,
        maxHoursPerWeek: 2,
        status: index === 2 ? ('CLOSED' as const) : ('OPEN' as const),
        closesAt: new Date('2035-01-01T00:00:00Z'),
        createdAt: new Date(index === 0 ? '2030-01-01T00:00:00Z' : '2030-01-02T00:00:00Z'),
        updatedAt: new Date(index === 0 ? '2034-01-01T00:00:00Z' : '2030-01-02T00:00:00Z'),
      })),
    });
    await app.listen(0, '127.0.0.1');
  }, 30_000);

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

  function get(path = listPath, token: string | null = 'admin') {
    if (!app) {
      throw new Error('The test API was not started');
    }
    const call = request(app.getHttpServer()).get(path);
    return token === null ? call : call.set('Authorization', `Bearer ${token}`);
  }

  it('requires authentication and a completed profile on both endpoints', async () => {
    for (const path of [listPath, `${listPath}/${fixtureIds[0]}`]) {
      const unauthenticated = await get(path, null)
        .expect(401)
        .expect('Content-Type', /application\/problem\+json/)
        .expect('WWW-Authenticate', 'Bearer');
      expect(unauthenticated.body.code).toBe('UNAUTHENTICATED');
      await get(path, 'invalid').expect(401);
      const unprofiled = await get(path, 'unprofiled-admin').expect(403);
      expect(unprofiled.body.code).toBe('PROFILE_REQUIRED');
    }
  });

  it('rejects ordinary users before querying private administrative context', async () => {
    for (const path of [listPath, `${listPath}/${fixtureIds[0]}`, `${listPath}/${randomUUID()}`]) {
      const response = await get(path, 'member')
        .expect(403)
        .expect('Content-Type', /application\/problem\+json/)
        .expect('Cache-Control', 'no-store');
      expect(response.body).toMatchObject({
        code: 'FORBIDDEN',
        requestId: response.headers['x-request-id'],
      });
      expect(response.body).not.toHaveProperty('resource');
    }
  });

  it('checks administrator permission on each request', async () => {
    await get().expect(200);
    adminPermission = false;
    try {
      for (const path of [listPath, `${listPath}/${fixtureIds[0]}`]) {
        const response = await get(path).expect(403);
        expect(response.body.code).toBe('FORBIDDEN');
      }
    } finally {
      adminPermission = true;
    }
  });

  it('lists only pending proposals with a default page of 20 in creation-time and ID order', async () => {
    const response = await get().expect(200).expect('Cache-Control', 'no-store');
    expect(response.body.items.map((item: { id: string }) => item.id)).toEqual(
      fixtureIds.slice(0, 20),
    );
    expect(response.body.nextCursor).toEqual(expect.any(String));
    for (const item of response.body.items) {
      expect(item.verificationStatus).toBe('PENDING_VERIFICATION');
      for (const field of ['normalizedOfficialUrl', 'createdAt', 'updatedAt', 'teams']) {
        expect(item).not.toHaveProperty(field);
      }
    }
  });

  it('pages equal timestamps without duplicates and excludes all resolved states', async () => {
    let cursor: string | undefined;
    const ids: string[] = [];
    do {
      const response = await get().query({ limit: 7, cursor }).expect(200);
      ids.push(...response.body.items.map((item: { id: string }) => item.id));
      cursor = response.body.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(ids).toEqual(expectedOrder);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('accepts the maximum page size and returns no cursor on the last page', async () => {
    const first = await get().query({ limit: 50 }).expect(200);
    expect(first.body.items).toHaveLength(50);
    const last = await get().query({ limit: 50, cursor: first.body.nextCursor }).expect(200);
    expect(last.body.items.map((item: { id: string }) => item.id)).toEqual(expectedOrder.slice(50));
    expect(last.body.nextCursor).toBeNull();
  });

  it('scopes cursors to the administrator, endpoint and page size', async () => {
    const first = await get().query({ limit: 1 }).expect(200);
    const cursor: string = first.body.nextCursor;
    for (const call of [
      get(undefined, 'other-admin').query({ limit: 1, cursor }),
      get().query({ limit: 2, cursor }),
      get('/v1/competitions').query({ limit: 1, cursor }),
    ]) {
      const response = await call.expect(400);
      expect(response.body.code).toBe('INVALID_CURSOR');
    }
    const publicPage = await get('/v1/competitions').query({ limit: 1 }).expect(200);
    const response = await get()
      .query({ limit: 1, cursor: publicPage.body.nextCursor })
      .expect(400);
    expect(response.body.code).toBe('INVALID_CURSOR');
  });

  it.each(['', 'not*a*cursor', 'x'.repeat(2049), Buffer.from('{}').toString('base64url')])(
    'rejects invalid cursor input: %s',
    async (cursor) => {
      const response = await get().query({ cursor }).expect(400);
      expect(response.body.code).toBe('INVALID_CURSOR');
    },
  );

  it.each(['', '0', '-1', '51', '1.5', 'abc', 'true'])(
    'rejects invalid page sizes: %s',
    async (limit) => {
      const response = await get().query({ limit }).expect(422);
      expect(response.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'limit', message: expect.any(String) }],
      });
    },
  );

  it.each(['q=fixture', 'status=VERIFIED', 'featured=true', 'limit=1&limit=2'])(
    'rejects unsupported filters or repeated parameters: %s',
    async (query) => {
      const response = await get(`${listPath}?${query}`).expect(422);
      expect(response.body.code).toBe('VALIDATION_FAILED');
    },
  );

  it('returns an empty page when the pending queue is empty', async () => {
    await database.competition.updateMany({
      where: { id: { in: expectedOrder } },
      data: { verificationStatus: 'VERIFIED' },
    });
    try {
      const response = await get().expect(200);
      expect(response.body).toEqual({ items: [], nextCursor: null });
    } finally {
      await database.competition.updateMany({
        where: { id: { in: expectedOrder } },
        data: { verificationStatus: 'PENDING_VERIFICATION' },
      });
    }
  });

  it.each([
    [ID.competitions.icpc, 'VERIFIED'],
    [ID.competitions.pendingGreenIdeas, 'PENDING_VERIFICATION'],
    [ID.competitions.rejectedWinterJam, 'REJECTED'],
    [ID.competitions.mergedIcpcDuplicate, 'MERGED'],
  ])('allows an administrator to inspect %s in state %s', async (id, status) => {
    const response = await get(`${listPath}/${id}`).expect(200).expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({
      id,
      verificationStatus: status,
      officialUrl: expect.stringMatching(/^https:\/\//),
      description: expect.any(String),
    });
    expect(response.body.mergedIntoCompetitionId).toBe(
      status === 'MERGED' ? ID.competitions.icpc : null,
    );
    expect(response.body).toHaveProperty('latestRecruitmentPost');
    expect(response.body).not.toHaveProperty('normalizedOfficialUrl');
  });

  it('preserves the public competition response while adding review-only context for administrators', async () => {
    const publicResponse = await get(`/v1/competitions/${ID.competitions.icpc}`).expect(200);
    const adminResponse = await get(`${listPath}/${ID.competitions.icpc}`).expect(200);
    const { mergedIntoCompetitionId, latestRecruitmentPost, ...competition } = adminResponse.body;
    expect(competition).toEqual(publicResponse.body);
    expect(mergedIntoCompetitionId).toBeNull();
    expect(latestRecruitmentPost).not.toBeNull();
    await get(`/v1/competitions/${ID.competitions.pendingGreenIdeas}`).expect(404);
  });

  it('returns null recruitment context and nullable fields when no post is linked', async () => {
    const response = await get(`${listPath}/${fixtureIds[1]}`).expect(200);
    expect(response.body).toMatchObject({
      latestRecruitmentPost: null,
      mergedIntoCompetitionId: null,
      coverImageUrl: null,
      locationLabel: null,
      mode: null,
      minTeamSize: null,
      maxTeamSize: null,
      reviewReason: null,
    });
    expect(response.body.registrationDeadlineAt).toBe('2019-01-01T00:00:00.000Z');
  });

  it('selects the most recently published post across teams, including closed posts and timestamp ties', async () => {
    const detail = await get(`${listPath}/${fixtureIds[0]}`).expect(200);
    expect(detail.body.latestRecruitmentPost).toEqual({
      id: postIds[2],
      role: 'Review role 3',
      team: { id: teamIds[1], name: 'Review team 2' },
      competition: {
        id: fixtureIds[0],
        title: 'Review fixture 1',
        category: 'TECHNOLOGY',
        coverImageUrl: null,
        verificationStatus: 'PENDING_VERIFICATION',
        reviewReason: null,
      },
    });
    const list = await get().query({ limit: 1 }).expect(200);
    expect(list.body.items[0]).toEqual(detail.body);
  });

  it('derives review context from the teams currently linked to the competition', async () => {
    await database.team.update({
      where: { id: teamIds[1]! },
      data: { competitionId: fixtureIds[1]! },
    });
    try {
      const source = await get(`${listPath}/${fixtureIds[0]}`).expect(200);
      expect(source.body.latestRecruitmentPost.id).toBe(postIds[1]);
      const target = await get(`${listPath}/${fixtureIds[1]}`).expect(200);
      expect(target.body.latestRecruitmentPost).toMatchObject({
        id: postIds[2],
        competition: { id: fixtureIds[1], title: 'Review fixture 2' },
      });
    } finally {
      await database.team.update({
        where: { id: teamIds[1]! },
        data: { competitionId: fixtureIds[0]! },
      });
    }
  });

  it('does not write moderation, expiry, application or notification state during reads', async () => {
    const post = await database.recruitmentPost.findUniqueOrThrow({
      where: { id: ID.posts.domDomDataExpired },
    });
    const application = await database.application.findUniqueOrThrow({
      where: { id: ID.applications.datToDomDomPending },
    });
    const competition = await database.competition.findUniqueOrThrow({
      where: { id: ID.competitions.spaceApps },
    });
    const notificationCount = await database.notification.count();
    await get().expect(200);
    await get(`${listPath}/${competition.id}`).expect(200);
    expect(await database.recruitmentPost.findUniqueOrThrow({ where: { id: post.id } })).toEqual(
      post,
    );
    expect(await database.application.findUniqueOrThrow({ where: { id: application.id } })).toEqual(
      application,
    );
    expect(await database.competition.findUniqueOrThrow({ where: { id: competition.id } })).toEqual(
      competition,
    );
    expect(await database.notification.count()).toBe(notificationCount);
  });

  it('distinguishes malformed IDs from missing records', async () => {
    const malformed = await get(`${listPath}/invalid`).expect(400);
    expect(malformed.body.code).toBe('INVALID_REQUEST');
    const missing = await get(`${listPath}/${randomUUID()}`).expect(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it('documents administrative reads and the supported review actions alongside the existing APIs', async () => {
    const response = await get('/api-docs-json').expect(200);
    const list = response.body.paths[listPath].get;
    const detail = response.body.paths[`${listPath}/{competitionId}`].get;
    expect(list.operationId).toBe('listPendingCompetitions');
    expect(detail.operationId).toBe('getCompetitionReview');
    expect(list.parameters.map((parameter: { name: string }) => parameter.name)).toEqual([
      'cursor',
      'limit',
    ]);
    expect(detail.parameters).toContainEqual(
      expect.objectContaining({
        name: 'competitionId',
        in: 'path',
        required: true,
      }),
    );
    expect(list.security).toEqual([{ SupabaseBearer: [] }]);
    expect(list.responses['403'].content['application/problem+json']).toBeDefined();
    expect(detail.responses['404'].content['application/problem+json']).toBeDefined();
    const review = response.body.paths[`${listPath}/{competitionId}`].patch;
    expect(review.operationId).toBe('resolveCompetitionReview');
    expect(
      review.requestBody.content['application/json'].schema.oneOf.map(
        (schema: { properties: { action: { enum: string[] } } }) =>
          schema.properties.action.enum[0],
      ),
    ).toEqual(['VERIFY', 'UPDATE', 'MERGE', 'REJECT']);
    expect(response.body.paths['/v1/recruitment-posts'].post.operationId).toBe(
      'publishRecruitmentPost',
    );
    expect(response.body.paths['/v1/me/teams'].get.operationId).toBe('listMyTeams');
  });
});
