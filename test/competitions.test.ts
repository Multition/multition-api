import 'reflect-metadata';
import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DEMO_IDS } from '../prisma/demo-data.js';
import { seedDemoData } from '../prisma/demo-seed.js';
import type { DatabaseService } from '../src/database.service.js';

const databaseUrl = process.env.DATABASE_URL;
const fixtureTitle = 'Phân trang Đội';
const fixtureIds = Array.from(
  { length: 6 },
  (_, index) => `70000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const expectedOrder = [
  fixtureIds[0],
  fixtureIds[1],
  fixtureIds[2],
  fixtureIds[3],
  fixtureIds[4],
  fixtureIds[5],
];
const unprofiledUserId = randomUUID();

describe.runIf(Boolean(databaseUrl))('competition discovery over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService | undefined;
  let admin: pg.Client | undefined;
  let createdDatabase = false;
  const testDatabaseName = `multition_competitions_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    // A separate database prevents these verified competitions from changing other seed-based tests.
    admin = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${testDatabaseName}"`);
    createdDatabase = true;

    const isolatedUrl = new URL(databaseUrl!);
    isolatedUrl.pathname = `/${testDatabaseName}`;
    const migrationClient = new pg.Client({ connectionString: isolatedUrl.href });
    await migrationClient.connect();
    try {
      const migrationsUrl = new URL('../prisma/migrations/', import.meta.url);
      const entries = await readdir(migrationsUrl, { withFileTypes: true });
      const directories = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      for (const directory of directories) {
        const sql = await readFile(new URL(`${directory}/migration.sql`, migrationsUrl), 'utf8');
        await migrationClient.query(sql);
      }
    } finally {
      await migrationClient.end();
    }

    vi.stubEnv('DATABASE_URL', isolatedUrl.href);
    const { createApp } = await import('../src/app.js');
    const { DatabaseService: DatabaseProvider } = await import('../src/database.service.js');
    const { SupabaseTokenVerifier } = await import('../src/auth/supabase-token-verifier.js');
    app = await createApp();
    database = app.get<DatabaseService>(DatabaseProvider);
    const verifier = app.get(SupabaseTokenVerifier);
    vi.spyOn(verifier, 'verify').mockImplementation(async (token) => {
      const subjects: Record<string, string> = {
        member: DEMO_IDS.users.an,
        'other-member': DEMO_IDS.users.binh,
        'new-member': unprofiledUserId,
      };
      const userId = subjects[token];
      return userId ? { userId, canModerateCompetitions: false } : null;
    });

    await seedDemoData(database);
    const deadlines = [
      '2030-01-01T00:00:00Z',
      '2030-01-01T00:00:00Z',
      '2030-01-02T00:00:00Z',
      null,
      null,
      '2000-01-03T00:00:00Z',
    ];
    await database.competition.createMany({
      data: fixtureIds.map((id, index) => ({
        id,
        title: index === 0 ? `${fixtureTitle} 100%_\\Edition` : `${fixtureTitle} ${index + 1}`,
        organizerName: 'Ban Đổi Mới',
        category: 'DESIGN',
        description: 'Competition discovery test fixture.',
        officialUrl: `https://example.org/discovery/${id}`,
        normalizedOfficialUrl: `https://example.org/discovery/${id}`,
        registrationDeadlineAt: deadlines[index] ? new Date(deadlines[index]) : null,
        featured: index === 0 || index === 3,
        verificationStatus: 'VERIFIED',
      })),
    });
    await app.listen(0, '127.0.0.1');
  }, 30_000);

  afterAll(async () => {
    try {
      await app?.close();
      if (!app) {
        await database?.$disconnect();
      }
      if (createdDatabase && admin) {
        await admin.query(`DROP DATABASE "${testDatabaseName}"`);
      }
    } finally {
      await admin?.end();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  function get(path = '/v1/competitions', token: string | null = 'member') {
    if (!app) {
      throw new Error('The test API was not started');
    }
    const query = request(app.getHttpServer()).get(path);
    return token === null ? query : query.set('Authorization', `Bearer ${token}`);
  }

  it('requires authentication and a completed profile on both endpoints', async () => {
    for (const path of ['/v1/competitions', `/v1/competitions/${DEMO_IDS.competitions.icpc}`]) {
      const unauthenticated = await get(path, null)
        .expect(401)
        .expect('Content-Type', /application\/problem\+json/)
        .expect('WWW-Authenticate', 'Bearer');
      expect(unauthenticated.body).toMatchObject({ code: 'UNAUTHENTICATED' });
      await get(path, 'invalid').expect(401);
      const missingProfile = await get(path, 'new-member').expect(403);
      expect(missingProfile.body).toMatchObject({ code: 'PROFILE_REQUIRED' });
    }
  });

  it('lists only verified competitions and excludes internal database fields', async () => {
    const response = await get().expect(200).expect('Cache-Control', 'no-store');
    const hiddenIds = [
      DEMO_IDS.competitions.pendingGreenIdeas,
      DEMO_IDS.competitions.rejectedWinterJam,
      DEMO_IDS.competitions.mergedIcpcDuplicate,
    ];
    expect(response.body.nextCursor).toBeNull();
    expect(response.body.items.length).toBeGreaterThan(0);
    for (const item of response.body.items) {
      expect(item.verificationStatus).toBe('VERIFIED');
      expect(hiddenIds).not.toContain(item.id);
      expect(item).not.toHaveProperty('normalizedOfficialUrl');
      expect(item).not.toHaveProperty('mergedIntoCompetitionId');
      expect(item).not.toHaveProperty('description');
    }
  });

  it('combines category and featured filters; false does not mean non-featured only', async () => {
    const featured = await get().query({ category: 'DESIGN', featured: true }).expect(200);
    expect(featured.body.items.map((item: { id: string }) => item.id)).toEqual([
      fixtureIds[0],
      fixtureIds[3],
    ]);
    const all = await get().query({ category: 'DESIGN', featured: false }).expect(200);
    expect(all.body.items.map((item: { id: string }) => item.id)).toEqual(expectedOrder);
    const mismatch = await get().query({ q: fixtureTitle, category: 'TECHNOLOGY' }).expect(200);
    expect(mismatch.body).toEqual({ items: [], nextCursor: null });
  });

  it.each(['  PHAN TRANG DOI  ', fixtureTitle.normalize('NFD'), 'BAN DOI MOI'])(
    'searches title or organizer without case or Vietnamese accents: %s',
    async (q) => {
      const response = await get().query({ q }).expect(200);
      expect(response.body.items.map((item: { id: string }) => item.id)).toEqual(expectedOrder);
    },
  );

  it.each(['%', '_', '\\'])('treats the SQL wildcard or escape %s literally', async (q) => {
    const response = await get().query({ q }).expect(200);
    expect(response.body.items.map((item: { id: string }) => item.id)).toEqual([fixtureIds[0]]);
  });

  it('returns an empty page for no matches and parameterizes search input', async () => {
    const response = await get().query({ q: "' OR 1=1 --" }).expect(200);
    expect(response.body).toEqual({ items: [], nextCursor: null });
    const hidden = await get().query({ q: 'y tuong xanh' }).expect(200);
    expect(hidden.body).toEqual({ items: [], nextCursor: null });
  });

  it('trims empty keywords and makes omitted featured equivalent to false', async () => {
    const defaultPage = await get().expect(200);
    const normalizedPage = await get()
      .query({ q: '   ', featured: 'false', limit: 20 })
      .expect(200);
    expect(normalizedPage.body).toEqual(defaultPage.body);
    await get().query({ limit: 50 }).expect(200);
  });

  it('pages across open, undated, and expired competitions with stable deadline and ID ordering', async () => {
    let cursor: string | undefined;
    const ids: string[] = [];
    for (let index = 0; index < expectedOrder.length; index += 1) {
      const response = await get().query({ q: fixtureTitle, limit: 1, cursor }).expect(200);
      expect(response.body.items).toHaveLength(1);
      ids.push(response.body.items[0].id);
      if (index === expectedOrder.length - 1) {
        expect(response.body.nextCursor).toBeNull();
      } else {
        expect(response.body.nextCursor).toEqual(expect.any(String));
        cursor = response.body.nextCursor;
      }
    }
    expect(ids).toEqual(expectedOrder);
  });

  it('rejects reuse of a cursor with another account, filter, or page size', async () => {
    const first = await get().query({ q: fixtureTitle, limit: 1 }).expect(200);
    const cursor: string = first.body.nextCursor;
    const requests = [
      get(undefined, 'other-member').query({ q: fixtureTitle, limit: 1, cursor }),
      get().query({ q: 'ICPC', limit: 1, cursor }),
      get().query({ q: fixtureTitle, category: 'DESIGN', limit: 1, cursor }),
      get().query({ q: fixtureTitle, featured: true, limit: 1, cursor }),
      get().query({ q: fixtureTitle, limit: 2, cursor }),
    ];
    for (const query of requests) {
      const response = await query.expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_CURSOR' });
    }
    await get()
      .query({ q: ` ${fixtureTitle} `, limit: 1, cursor })
      .expect(200);
  });

  it.each(['bad*cursor', '', 'x'.repeat(2049)])(
    'returns INVALID_CURSOR for malformed cursors',
    async (cursor) => {
      const response = await get().query({ cursor }).expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_CURSOR' });
    },
  );

  it.each([
    { q: 'x'.repeat(101) },
    { category: 'UNKNOWN' },
    { featured: 'yes' },
    { limit: '0' },
    { limit: '51' },
    { limit: '1.5' },
    { limit: '1e1' },
    { q: ['first', 'second'] },
    { featured: ['true', 'false'] },
  ])('returns validation errors for invalid query fields %j', async (query) => {
    const response = await get().query(query).expect(422);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: expect.any(Array),
      requestId: response.headers['x-request-id'],
    });
  });

  it('returns the same seeded competition with detailed fields and UTC timestamps', async () => {
    const response = await get(`/v1/competitions/${DEMO_IDS.competitions.icpc}`).expect(200);
    expect(response.body).toMatchObject({
      id: DEMO_IDS.competitions.icpc,
      verificationStatus: 'VERIFIED',
      officialUrl: 'https://icpc.global/',
      minTeamSize: 3,
      maxTeamSize: 3,
      registrationDeadlineAt: expect.stringMatching(/Z$/),
      description: expect.any(String),
    });
    expect(response.body).not.toHaveProperty('normalizedOfficialUrl');
    const withoutDeadline = await get(`/v1/competitions/${fixtureIds[3]}`).expect(200);
    expect(withoutDeadline.body).toMatchObject({
      registrationDeadlineAt: null,
      minTeamSize: null,
      maxTeamSize: null,
    });
  });

  it.each([
    DEMO_IDS.competitions.pendingGreenIdeas,
    DEMO_IDS.competitions.rejectedWinterJam,
    DEMO_IDS.competitions.mergedIcpcDuplicate,
    '70000000-0000-4000-8000-000000000099',
  ])('returns 404 for a missing or non-verified competition: %s', async (id) => {
    const response = await get(`/v1/competitions/${id}`)
      .expect(404)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects malformed path IDs with the shared problem shape', async () => {
    const response = await get('/v1/competitions/not-a-uuid')
      .expect(400)
      .expect('Content-Type', /application\/problem\+json/);
    expect(response.body).toMatchObject({
      code: 'INVALID_REQUEST',
      status: 400,
      requestId: response.headers['x-request-id'],
    });
  });

  it('documents both operations, authentication, query fields, and the UUID path parameter', async () => {
    const response = await get('/api-docs-json').expect(200);
    const list = response.body.paths['/v1/competitions'].get;
    const detail = response.body.paths['/v1/competitions/{competitionId}'].get;
    expect(list.operationId).toBe('listCompetitions');
    expect(list.security).toEqual([{ SupabaseBearer: [] }]);
    expect(list.parameters.map((parameter: { name: string }) => parameter.name).sort()).toEqual([
      'category',
      'cursor',
      'featured',
      'limit',
      'q',
    ]);
    expect(detail.operationId).toBe('getCompetition');
    expect(detail.parameters).toContainEqual(
      expect.objectContaining({
        name: 'competitionId',
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
      }),
    );
  });
});
