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
const now = new Date('2026-12-15T12:00:00Z');
const unprofiledUserId = randomUUID();
const fixtureCompetitionId = '71000000-0000-4000-8000-000000000001';
const fixtureTeamId = '71000000-0000-4000-8000-000000000002';
const fixtureIds = Array.from(
  { length: 6 },
  (_, index) => `72000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const expectedOrder = [fixtureIds[2], fixtureIds[1], fixtureIds[3], fixtureIds[0]];
const fixtureKeyword = 'Đội Bình Minh';

type PostItem = {
  id: string;
  status: string;
  slotsRemaining: number;
  competition: { id: string; verificationStatus: string };
};

describe.runIf(Boolean(databaseUrl))('recruitment discovery over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let createdDatabase = false;
  const testDatabaseName = `multition_recruitment_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    // Discovery fixtures must not change the seed or pagination observed by other test files.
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
    vi.spyOn(app.get(SupabaseTokenVerifier), 'verify').mockImplementation(async (token) => {
      const userId =
        token === 'new-member' ? unprofiledUserId : ID.users[token as keyof typeof ID.users];
      return userId ? { userId, canModerateCompetitions: false } : null;
    });
    await seedDemoData(database);
    await database.competition.create({
      data: {
        id: fixtureCompetitionId,
        title: 'Cuộc thi Phân trang',
        organizerName: 'Ban tổ chức riêng',
        category: 'DESIGN',
        description: 'Competition for recruitment discovery tests.',
        officialUrl: 'https://example.org/recruitment-discovery',
        normalizedOfficialUrl: 'https://example.org/recruitment-discovery',
        verificationStatus: 'VERIFIED',
      },
    });
    await database.team.create({
      data: {
        id: fixtureTeamId,
        name: `${fixtureKeyword} 100%_\\Edition`,
        competitionId: fixtureCompetitionId,
        targetTeamSize: 6,
        memberships: {
          create: { userId: ID.users.dat, role: 'CAPTAIN' },
        },
      },
    });
    const createdAt = [
      '2026-12-10T00:00:00Z',
      '2026-12-12T00:00:00Z',
      '2026-12-12T00:00:00Z',
      '2026-12-11T00:00:00Z',
      '2026-12-13T00:00:00Z',
      '2026-12-14T00:00:00Z',
    ];
    for (const [index, id] of fixtureIds.entries()) {
      let status: 'OPEN' | 'EXPIRED' | 'CLOSED' = 'OPEN';
      if (index === 4) {
        status = 'EXPIRED';
      } else if (index === 5) {
        status = 'CLOSED';
      }
      await database.recruitmentPost.create({
        data: {
          id,
          teamId: fixtureTeamId,
          role: index === 0 ? 'Kỹ sư đồ họa' : 'Lập trình viên',
          slotsTotal: 1,
          description: 'Nội dung không dùng để tìm kiếm',
          commitmentMode: 'ONLINE',
          minHoursPerWeek: 3,
          maxHoursPerWeek: 6,
          goal: 'Mục tiêu không dùng để tìm kiếm',
          status,
          moderationClosedReason: index === 5 ? 'COMPETITION_MERGE_CONFLICT' : null,
          closesAt: new Date(index === 4 ? '2026-12-14T00:00:00Z' : '2030-01-01T00:00:00Z'),
          createdAt: new Date(createdAt[index]!),
          updatedAt: new Date(createdAt[index]!),
          requiredSkills: {
            create:
              index === 0
                ? ['Zebra', 'Mỹ thuật', 'Mỹ nghệ', 'Alpha'].map((skillName, position) => ({
                    skillName,
                    position,
                  }))
                : [],
          },
        },
      });
    }
    await app.listen(0, '127.0.0.1');
  }, 30_000);

  beforeEach(() => {
    // Freeze only Date: network, database and HTTP timeouts continue to use real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    try {
      await app?.close();
      if (createdDatabase && admin) {
        await admin.query(`DROP DATABASE "${testDatabaseName}"`);
      }
    } finally {
      await admin?.end();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  function get(path = '/v1/recruitment-posts', token: string | null = 'an') {
    if (!app) {
      throw new Error('The test API was not started');
    }
    const query = request(app.getHttpServer()).get(path);
    return token === null ? query : query.set('Authorization', `Bearer ${token}`);
  }

  it('requires authentication and a completed profile on both endpoints', async () => {
    for (const path of [
      '/v1/recruitment-posts',
      `/v1/recruitment-posts/${ID.posts.novaMobileOpen}`,
    ]) {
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

  it('lists only effectively open posts with seats and includes pending competitions', async () => {
    const response = await get().expect(200).expect('Cache-Control', 'no-store');
    const items: PostItem[] = response.body.items;
    expect(items.map(({ id }) => id)).toEqual([
      ...expectedOrder,
      ID.posts.bitwiseCppOpen,
      ID.posts.orbitDesignerOpen,
      ID.posts.novaMobileOpen,
      ID.posts.laXanhDesignOpen,
      ID.posts.gieoFinanceOpen,
    ]);
    for (const item of items) {
      expect(item.status).toBe('OPEN');
      expect(item.slotsRemaining).toBeGreaterThan(0);
      expect(['VERIFIED', 'PENDING_VERIFICATION']).toContain(item.competition.verificationStatus);
      expect(item).not.toHaveProperty('viewer');
    }
    expect(response.body.nextCursor).toBeNull();
  });

  it('filters by the verified competition ID and combines it with the keyword', async () => {
    const response = await get().query({ competitionId: ID.competitions.imagineCup }).expect(200);
    expect(response.body.items.map((item: PostItem) => item.id)).toEqual([
      ID.posts.orbitDesignerOpen,
      ID.posts.novaMobileOpen,
    ]);
    const filtered = await get()
      .query({ competitionId: ID.competitions.imagineCup, q: 'nova' })
      .expect(200);
    expect(filtered.body.items.map((item: PostItem) => item.id)).toEqual([ID.posts.novaMobileOpen]);
    const empty = await get().query({ competitionId: ID.competitions.spaceApps }).expect(200);
    expect(empty.body).toEqual({ items: [], nextCursor: null });
  });

  it.each([
    ID.competitions.pendingGreenIdeas,
    ID.competitions.rejectedWinterJam,
    ID.competitions.mergedIcpcDuplicate,
    '71000000-0000-4000-8000-000000000099',
  ])(
    'returns 404 for an unavailable competition filter, even without matching posts: %s',
    async (competitionId) => {
      const response = await get().query({ competitionId, q: 'no matching post' }).expect(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    },
  );

  it.each([
    { q: '  DOI BINH MINH  ', ids: expectedOrder },
    { q: fixtureKeyword.normalize('NFD'), ids: expectedOrder },
    { q: 'KY SU DO HOA', ids: [fixtureIds[0]] },
    { q: 'MY', ids: [fixtureIds[0]] },
    { q: 'CUOC THI PHAN TRANG', ids: expectedOrder },
  ])('searches the documented fields without case or accents: $q', async ({ q, ids }) => {
    const response = await get().query({ q }).expect(200);
    expect(response.body.items.map((item: PostItem) => item.id)).toEqual(ids);
  });

  it.each(['%', '_', '\\'])('treats SQL wildcard or escape %s literally', async (q) => {
    const response = await get().query({ q }).expect(200);
    expect(response.body.items.map((item: PostItem) => item.id)).toEqual(expectedOrder);
  });

  it.each(["' OR 1=1 --", 'Nội dung không dùng', 'Mục tiêu không dùng', 'Ban tổ chức riêng'])(
    'returns an empty page for no match or a field outside the search scope: %s',
    async (q) => {
      const response = await get().query({ q }).expect(200);
      expect(response.body).toEqual({ items: [], nextCursor: null });
    },
  );

  it('treats empty keywords as omitted and accepts the maximum page size', async () => {
    const defaultPage = await get().expect(200);
    const emptyKeyword = await get().query({ q: '   ', limit: 20 }).expect(200);
    expect(emptyKeyword.body).toEqual(defaultPage.body);
    await get().query({ limit: 50 }).expect(200);
  });

  it('pages newest first with descending ID ties', async () => {
    let cursor: string | undefined;
    const ids: string[] = [];
    for (const [index] of expectedOrder.entries()) {
      const response = await get().query({ q: fixtureKeyword, limit: 1, cursor }).expect(200);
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

  it('binds cursors to the account, endpoint, filters and page size', async () => {
    const first = await get().query({ q: fixtureKeyword, limit: 1 }).expect(200);
    const cursor: string = first.body.nextCursor;
    const queries = [
      get(undefined, 'binh').query({ q: fixtureKeyword, limit: 1, cursor }),
      get().query({ q: 'Nova', limit: 1, cursor }),
      get().query({ q: fixtureKeyword, competitionId: fixtureCompetitionId, limit: 1, cursor }),
      get().query({ q: fixtureKeyword, limit: 2, cursor }),
      get('/v1/competitions').query({ q: fixtureKeyword, limit: 1, cursor }),
    ];
    for (const query of queries) {
      const response = await query.expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_CURSOR' });
    }
    await get()
      .query({ q: ` ${fixtureKeyword} `, limit: 1, cursor })
      .expect(200);
  });

  it.each(['', 'bad*cursor', 'x'.repeat(2049), ['first', 'second']])(
    'returns INVALID_CURSOR for malformed cursors',
    async (cursor) => {
      const response = await get().query({ cursor }).expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_CURSOR' });
    },
  );

  it.each([
    { q: 'x'.repeat(101) },
    { q: ['first', 'second'] },
    { competitionId: 'not-a-uuid' },
    { competitionId: '' },
    { competitionId: [ID.competitions.icpc, ID.competitions.imagineCup] },
    { limit: '0' },
    { limit: '51' },
    { limit: '1.5' },
    { limit: '1e1' },
    { category: 'TECHNOLOGY' },
  ])('returns field validation errors for invalid query fields %j', async (query) => {
    const response = await get().query(query).expect(422);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: expect.any(Array),
      requestId: response.headers['x-request-id'],
    });
  });

  it('maps public fields, skill order and current member counts without leaking private data', async () => {
    const response = await get(`/v1/recruitment-posts/${ID.posts.novaMobileOpen}`).expect(200);
    expect(response.body).toMatchObject({
      id: ID.posts.novaMobileOpen,
      team: { id: ID.teams.nova, name: 'Nova' },
      competition: {
        id: ID.competitions.imagineCup,
        verificationStatus: 'VERIFIED',
        reviewReason: null,
      },
      captain: { id: ID.users.binh, displayName: 'Lê Thanh Bình', avatarUrl: null },
      confirmedMemberCount: 3,
      targetTeamSize: 4,
      requiredSkills: ['React Native', 'TypeScript'],
      commitment: { mode: 'HYBRID', minHoursPerWeek: 8, maxHoursPerWeek: 12 },
      slotsTotal: 1,
      slotsFilled: 0,
      slotsRemaining: 1,
      status: 'OPEN',
      moderationClosedReason: null,
      closesAt: expect.stringMatching(/Z$/),
      createdAt: expect.stringMatching(/Z$/),
      updatedAt: expect.stringMatching(/Z$/),
    });
    expect(Object.keys(response.body).sort()).toEqual(
      [
        'id',
        'role',
        'team',
        'competition',
        'captain',
        'confirmedMemberCount',
        'targetTeamSize',
        'description',
        'requiredSkills',
        'commitment',
        'goal',
        'slotsTotal',
        'slotsFilled',
        'slotsRemaining',
        'status',
        'moderationClosedReason',
        'closesAt',
        'createdAt',
        'updatedAt',
        'viewer',
      ].sort(),
    );
    expect(Object.keys(response.body.captain).sort()).toEqual(['avatarUrl', 'displayName', 'id']);
    expect(Object.keys(response.body.competition).sort()).toEqual(
      ['id', 'title', 'category', 'coverImageUrl', 'verificationStatus', 'reviewReason'].sort(),
    );
    const fixture = await get(`/v1/recruitment-posts/${fixtureIds[0]}`).expect(200);
    expect(fixture.body.requiredSkills).toEqual(['Zebra', 'Mỹ thuật', 'Mỹ nghệ', 'Alpha']);
    const bitwise = await get(`/v1/recruitment-posts/${ID.posts.bitwiseCppOpen}`).expect(200);
    expect(bitwise.body.confirmedMemberCount).toBe(1);
    const filled = await get(`/v1/recruitment-posts/${ID.posts.bitwiseAlgoFilled}`).expect(200);
    expect(filled.body.slotsFilled).toBe(1);
    expect(filled.body.slotsRemaining).toBe(0);
  });

  it.each([
    { postId: ID.posts.novaBackendFilled, status: 'FILLED' },
    { postId: ID.posts.saoMaiWebClosed, status: 'CLOSED' },
    { postId: ID.posts.domDomDataExpired, status: 'EXPIRED' },
    { postId: fixtureIds[4], status: 'EXPIRED' },
    { postId: fixtureIds[5], status: 'CLOSED' },
  ])(
    'keeps a terminal post readable with zero remaining seats: $status',
    async ({ postId, status }) => {
      const response = await get(`/v1/recruitment-posts/${postId}`).expect(200);
      expect(response.body).toMatchObject({ status, slotsRemaining: 0 });
    },
  );

  it.each([
    { offset: -1, status: 'OPEN', listed: true },
    { offset: 0, status: 'EXPIRED', listed: false },
    { offset: 1, status: 'EXPIRED', listed: false },
  ])(
    'uses the same effective status at the expiry boundary: $offset ms',
    async ({ offset, status, listed }) => {
      vi.setSystemTime(new Date(new Date('2027-02-15T16:59:59Z').getTime() + offset));
      const detail = await get(`/v1/recruitment-posts/${ID.posts.orbitDesignerOpen}`, 'dat').expect(
        200,
      );
      expect(detail.body).toMatchObject({
        status,
        slotsRemaining: listed ? 2 : 0,
        viewer: { applicationId: null, applyBlockedReason: listed ? null : 'POST_NOT_OPEN' },
      });
      const list = await get().query({ competitionId: ID.competitions.imagineCup }).expect(200);
      expect(list.body.items.some((item: PostItem) => item.id === ID.posts.orbitDesignerOpen)).toBe(
        listed,
      );
    },
  );

  it.each([
    {
      user: 'an',
      post: 'novaMobileOpen',
      application: 'anToNovaMobilePending',
      reason: 'APPLICATION_EXISTS',
    },
    {
      user: 'an',
      post: 'gieoFinanceOpen',
      application: null,
      reason: null,
    },
    {
      user: 'dat',
      post: 'novaBackendFilled',
      application: 'datToNovaBackendRejected',
      reason: 'APPLICATION_EXISTS',
    },
    {
      user: 'chi',
      post: 'novaBackendFilled',
      application: 'chiToNovaBackendAccepted',
      reason: 'APPLICATION_EXISTS',
    },
    {
      user: 'giang',
      post: 'saoMaiWebClosed',
      application: 'giangToSaoMaiClosed',
      reason: 'APPLICATION_EXISTS',
    },
    {
      user: 'dat',
      post: 'domDomDataExpired',
      application: 'datToDomDomPending',
      reason: 'APPLICATION_EXISTS',
    },
    { user: 'binh', post: 'novaMobileOpen', application: null, reason: 'ALREADY_IN_TEAM' },
    { user: 'chi', post: 'orbitDesignerOpen', application: null, reason: 'ALREADY_IN_TEAM' },
    { user: 'son', post: 'domDomDataExpired', application: null, reason: 'ALREADY_IN_TEAM' },
    { user: 'dat', post: 'bitwiseCppOpen', application: null, reason: null },
    { user: 'an', post: 'laXanhDesignOpen', application: null, reason: null },
    { user: 'an', post: 'saoMaiWebClosed', application: null, reason: 'POST_NOT_OPEN' },
    { user: 'an', post: 'novaBackendFilled', application: null, reason: 'POST_NOT_OPEN' },
  ] as const)(
    'evaluates only the caller with the required blocking priority: $user / $post',
    async ({ user, post, application, reason }) => {
      const response = await get(`/v1/recruitment-posts/${ID.posts[post]}`, user).expect(200);
      expect(response.body.viewer).toEqual({
        applicationId: application === null ? null : ID.applications[application],
        applyBlockedReason: reason,
        ...(post === 'gieoFinanceOpen' && user === 'an' && { canReapply: true }),
      });
    },
  );

  it('exposes pending competition references and participant-facing rejection reasons', async () => {
    const pending = await get(`/v1/recruitment-posts/${ID.posts.laXanhDesignOpen}`).expect(200);
    expect(pending.body.competition).toMatchObject({
      id: ID.competitions.pendingGreenIdeas,
      verificationStatus: 'PENDING_VERIFICATION',
      reviewReason: null,
    });
    const rejected = await get(`/v1/recruitment-posts/${ID.posts.saoMaiWebClosed}`).expect(200);
    expect(rejected.body.competition).toMatchObject({
      verificationStatus: 'REJECTED',
      reviewReason: 'Link không phải trang chính thức của ban tổ chức.',
    });
    expect(rejected.body.moderationClosedReason).toBe('COMPETITION_REJECTED');
    const mergeConflict = await get(`/v1/recruitment-posts/${fixtureIds[5]}`).expect(200);
    expect(mergeConflict.body.moderationClosedReason).toBe('COMPETITION_MERGE_CONFLICT');
  });

  it('reads the current competition through the team after it is moved to a canonical competition', async () => {
    await database.team.update({
      where: { id: fixtureTeamId },
      data: { competitionId: ID.competitions.spaceApps },
    });
    try {
      const detail = await get(`/v1/recruitment-posts/${fixtureIds[0]}`).expect(200);
      expect(detail.body.competition.id).toBe(ID.competitions.spaceApps);
      const list = await get()
        .query({ competitionId: ID.competitions.spaceApps, q: fixtureKeyword })
        .expect(200);
      expect(list.body.items.map((item: PostItem) => item.id)).toEqual(expectedOrder);
      const old = await get().query({ competitionId: fixtureCompetitionId }).expect(200);
      expect(old.body).toEqual({ items: [], nextCursor: null });
    } finally {
      await database.team.update({
        where: { id: fixtureTeamId },
        data: { competitionId: fixtureCompetitionId },
      });
    }
  });

  it('excludes open posts if their competition is rejected or merged', async () => {
    try {
      for (const verificationStatus of ['REJECTED', 'MERGED'] as const) {
        await database.competition.update({
          where: { id: fixtureCompetitionId },
          data: {
            verificationStatus,
            reviewReason: verificationStatus === 'REJECTED' ? 'Test rejection' : null,
            mergedIntoCompetitionId: verificationStatus === 'MERGED' ? ID.competitions.icpc : null,
          },
        });
        const list = await get().query({ q: fixtureKeyword }).expect(200);
        expect(list.body).toEqual({ items: [], nextCursor: null });
      }
    } finally {
      await database.competition.update({
        where: { id: fixtureCompetitionId },
        data: { verificationStatus: 'VERIFIED', reviewReason: null, mergedIntoCompetitionId: null },
      });
    }
  });

  it('does not persist expiry, resolve pending applications or emit notifications during reads', async () => {
    const before = await database.notification.count();
    await get(`/v1/recruitment-posts/${ID.posts.domDomDataExpired}`, 'dat').expect(200);
    await get().expect(200);
    const post = await database.recruitmentPost.findUniqueOrThrow({
      where: { id: ID.posts.domDomDataExpired },
    });
    const application = await database.application.findUniqueOrThrow({
      where: { id: ID.applications.datToDomDomPending },
    });
    expect(post.status).toBe('OPEN');
    expect(application.status).toBe('PENDING');
    expect(await database.notification.count()).toBe(before);
  });

  it('returns shared errors for missing posts and malformed path IDs', async () => {
    const missing = await get('/v1/recruitment-posts/72000000-0000-4000-8000-000000000099').expect(
      404,
    );
    expect(missing.body).toMatchObject({ code: 'NOT_FOUND' });
    const malformed = await get('/v1/recruitment-posts/not-a-uuid')
      .expect(400)
      .expect('Content-Type', /application\/problem\+json/);
    expect(malformed.body).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: malformed.headers['x-request-id'],
    });
  });

  it('documents authentication, the list query and viewer eligibility on the detail response', async () => {
    const response = await get('/api-docs-json').expect(200);
    const list = response.body.paths['/v1/recruitment-posts'].get;
    const detail = response.body.paths['/v1/recruitment-posts/{postId}'].get;
    expect(list.operationId).toBe('listRecruitmentPosts');
    expect(list.security).toEqual([{ SupabaseBearer: [] }]);
    expect(list.parameters.map((parameter: { name: string }) => parameter.name).sort()).toEqual([
      'competitionId',
      'cursor',
      'limit',
      'q',
    ]);
    expect(detail.operationId).toBe('getRecruitmentPost');
    expect(detail.security).toEqual([{ SupabaseBearer: [] }]);
    expect(detail.parameters).toContainEqual({
      name: 'postId',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
    expect(
      detail.responses['200'].content['application/json'].schema.allOf[1].properties.viewer
        .required,
    ).toEqual(['applicationId', 'applyBlockedReason']);
  });
});
