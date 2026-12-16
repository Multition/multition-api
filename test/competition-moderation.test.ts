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
const competitionId = '79000000-0000-4000-8000-000000000001';
const verifiedId = '79000000-0000-4000-8000-000000000002';
const sourceUrl = 'https://example.org/moderation-source';
const teamIds = ['7a000000-0000-4000-8000-000000000001', '7a000000-0000-4000-8000-000000000002'];
const postIds = [
  '7b000000-0000-4000-8000-000000000001',
  '7b000000-0000-4000-8000-000000000002',
  '7b000000-0000-4000-8000-000000000003',
  '7b000000-0000-4000-8000-000000000004',
];
const unprofiledId = randomUUID();
const expiredAt = new Date(now.getTime() - 1000);

describe.runIf(Boolean(databaseUrl))('competition moderation over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let isolatedUrl: string;
  let createdDatabase = false;
  const databaseName = `multition_moderation_${randomUUID().replaceAll('-', '')}`;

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
        admin: ID.users.ngoc,
        'other-admin': ID.users.phuong,
        'captain-admin': ID.users.binh,
        captain: ID.users.binh,
        member: ID.users.chi,
        applicant: ID.users.an,
        'new-captain': ID.users.dat,
        'unprofiled-admin': unprofiledId,
      };
      const userId = subjects[token];
      return userId ? { userId, canModerateCompetitions: token.includes('admin') } : null;
    });
    await seedDemoData(database);
    await app.listen(0, '127.0.0.1');
  }, 30_000);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    // Only this file uses this database; preserve seed and recreate moderation fixtures.
    await database.team.deleteMany({ where: { id: { notIn: Object.values(ID.teams) } } });
    await database.conversation.deleteMany({
      where: { id: { notIn: Object.values(ID.conversations) } },
    });
    await database.competition.deleteMany({
      where: { id: { notIn: Object.values(ID.competitions) } },
    });
    await database.idempotencyRecord.deleteMany({});
    await database.competition.createMany({
      data: [
        {
          id: competitionId,
          title: 'Moderation source',
          organizerName: 'Original organizer',
          category: 'TECHNOLOGY',
          officialUrl: sourceUrl,
          normalizedOfficialUrl: sourceUrl,
          description: 'Original description',
          locationLabel: 'Original location',
          mode: 'ONLINE',
          registrationDeadlineAt: new Date('2027-03-01T00:00:00Z'),
          minTeamSize: 2,
          maxTeamSize: 5,
        },
        {
          id: verifiedId,
          title: 'Verified moderation target',
          organizerName: 'Verified organizer',
          category: 'OTHER',
          officialUrl: `${sourceUrl}/verified`,
          normalizedOfficialUrl: `${sourceUrl}/verified`,
          verificationStatus: 'VERIFIED',
          minTeamSize: 2,
          maxTeamSize: 5,
        },
      ],
    });
    for (const [index, id] of teamIds.entries()) {
      await database.team.create({
        data: {
          id,
          competitionId,
          name: `Moderation team ${index + 1}`,
          targetTeamSize: index + 3,
          memberships: {
            create: { userId: index === 0 ? ID.users.binh : ID.users.ha, role: 'CAPTAIN' },
          },
        },
      });
      const conversation = await database.conversation.create({ data: { kind: 'TEAM' } });
      await database.teamConversation.create({
        data: { teamId: id, conversationId: conversation.id },
      });
    }
    await database.recruitmentPost.createMany({
      data: postIds.map((id, index) => ({
        id,
        teamId: index === 3 ? teamIds[1]! : teamIds[0]!,
        role: `Moderation role ${index + 1}`,
        description: 'Moderation post fixture',
        slotsTotal: 1,
        commitmentMode: 'ONLINE' as const,
        minHoursPerWeek: 1,
        maxHoursPerWeek: 2,
        status: index === 1 ? ('CLOSED' as const) : ('OPEN' as const),
        closesAt: index === 2 ? expiredAt : new Date('2027-02-01T00:00:00Z'),
        createdAt: new Date(now.getTime() - (index === 1 || index === 3 ? 1 : 2) * 86_400_000),
      })),
    });
    await database.application.createMany({
      data: [
        { postId: postIds[0]!, applicantId: ID.users.an },
        { postId: postIds[2]!, applicantId: ID.users.chi },
        { postId: postIds[3]!, applicantId: ID.users.linh },
        {
          postId: postIds[0]!,
          applicantId: ID.users.dung,
          status: 'WITHDRAWN' as const,
          resolvedAt: now,
        },
        {
          postId: postIds[1]!,
          applicantId: ID.users.giang,
          status: 'REJECTED' as const,
          resolvedAt: now,
        },
      ].map((application) => ({
        ...application,
        createdAt: new Date(now.getTime() - 86_400_000),
      })),
    });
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

  function review(body: object, id = competitionId, token: string | null = 'admin') {
    if (!app) {
      throw new Error('The test API was not started');
    }
    const call = request(app.getHttpServer()).patch(`/v1/admin/competitions/${id}`);
    if (token !== null) {
      call.set('Authorization', `Bearer ${token}`);
    }
    return call.send(body);
  }

  function get(path: string, token = 'admin') {
    return request(app!.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  }

  function publish(teamId = teamIds[0]!, body?: object, token = 'captain') {
    return request(app!.getHttpServer())
      .post('/v1/recruitment-posts')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send(
        body ?? {
          teamId,
          post: {
            role: 'New role',
            slotsTotal: 1,
            description: 'New publication',
            requiredSkills: [],
            commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
            closesAt: '2027-02-01T00:00:00Z',
          },
        },
      );
  }

  async function snapshot() {
    return {
      competitions: await database.competition.findMany({ orderBy: { id: 'asc' } }),
      teams: await database.team.findMany({ orderBy: { id: 'asc' } }),
      memberships: await database.teamMembership.findMany({ orderBy: { id: 'asc' } }),
      posts: await database.recruitmentPost.findMany({ orderBy: { id: 'asc' } }),
      applications: await database.application.findMany({ orderBy: { id: 'asc' } }),
      notifications: await database.notification.findMany({ orderBy: { id: 'asc' } }),
      conversations: await database.conversation.findMany({ orderBy: { id: 'asc' } }),
      teamConversations: await database.teamConversation.findMany({ orderBy: { teamId: 'asc' } }),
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

  it('requires authentication, onboarding and administrator permission', async () => {
    const body = { action: 'VERIFY' };
    const before = await snapshot();
    for (const token of [null, 'invalid']) {
      await review(body, competitionId, token).expect(401);
    }
    const profile = await review(body, competitionId, 'unprofiled-admin').expect(403);
    expect(profile.body.code).toBe('PROFILE_REQUIRED');
    for (const token of ['captain', 'member']) {
      const denied = await review(body, competitionId, token).expect(403);
      expect(denied.body.code).toBe('FORBIDDEN');
    }
    expect(await snapshot()).toEqual(before);
  });

  it('verifies and corrects the same ID, updates public reads and notifies each captain via their latest post', async () => {
    const before = await snapshot();
    const response = await review({
      action: 'VERIFY',
      changes: {
        title: '  Verified source  ',
        organizerName: ' Updated organizer ',
        category: 'DESIGN',
        officialUrl: 'https://EXAMPLE.org:443/moderation-corrected#source',
        description: ' Updated description ',
        featured: true,
        minTeamSize: 3,
        maxTeamSize: 4,
      },
    })
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({
      id: competitionId,
      title: 'Verified source',
      organizerName: 'Updated organizer',
      category: 'DESIGN',
      description: 'Updated description',
      featured: true,
      verificationStatus: 'VERIFIED',
      minTeamSize: 3,
      maxTeamSize: 4,
      latestRecruitmentPost: { id: postIds[3] },
    });
    const record = await database.competition.findUniqueOrThrow({ where: { id: competitionId } });
    expect(record.normalizedOfficialUrl).toBe('https://example.org/moderation-corrected');
    const publicRead = await get(`/v1/competitions/${competitionId}`).expect(200);
    expect(publicRead.body.title).toBe('Verified source');
    const post = await get(`/v1/recruitment-posts/${postIds[0]}`).expect(200);
    expect(post.body.competition).toMatchObject({
      id: competitionId,
      title: 'Verified source',
      verificationStatus: 'VERIFIED',
    });
    const queue = await get('/v1/admin/competitions').expect(200);
    expect(queue.body.items.map((item: { id: string }) => item.id)).not.toContain(competitionId);
    const notifications = await database.notification.findMany({
      where: { recruitmentPostId: { in: postIds }, type: 'COMPETITION_VERIFIED' },
      orderBy: { recipientId: 'asc' },
    });
    expect(notifications).toMatchObject([
      { recipientId: ID.users.binh, actorId: ID.users.ngoc, recruitmentPostId: postIds[1] },
      { recipientId: ID.users.ha, actorId: ID.users.ngoc, recruitmentPostId: postIds[3] },
    ]);
    const inbox = await get('/v1/notifications?unreadOnly=true', 'captain').expect(200);
    expect(inbox.body.items).toContainEqual(expect.objectContaining({
      id: notifications[0]!.id,
      type: 'COMPETITION_VERIFIED',
      target: { kind: 'RECRUITMENT_POST', id: postIds[1] },
      readAt: null,
    }));
    expect(inbox.body.items).not.toContainEqual(expect.objectContaining({ id: notifications[1]!.id }));
    expect((await snapshot()).memberships).toEqual(before.memberships);
    expect((await snapshot()).teamConversations).toEqual(before.teamConversations);
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postIds[0]! } })).status,
    ).toBe('OPEN');
    const expired = await database.application.findUniqueOrThrow({
      where: { postId_applicantId: { postId: postIds[2]!, applicantId: ID.users.chi } },
    });
    expect(expired).toMatchObject({
      status: 'CLOSED',
      closedReason: 'POST_EXPIRED',
      resolvedAt: expiredAt,
    });
  });

  it('verifies without corrections and preserves omitted fields', async () => {
    const before = await database.competition.findUniqueOrThrow({ where: { id: competitionId } });
    const response = await review({ action: 'VERIFY' }).expect(200);
    expect(response.body).toMatchObject({
      id: competitionId,
      title: before.title,
      description: before.description,
      featured: false,
      verificationStatus: 'VERIFIED',
    });
  });

  it('updates a verified record, clears nullable fields and does not emit another verification event', async () => {
    await review({ action: 'VERIFY' }).expect(200);
    const beforeCount = await database.notification.count();
    const response = await review({
      action: 'UPDATE',
      changes: {
        description: '  ',
        coverImageUrl: null,
        locationLabel: null,
        mode: null,
        registrationDeadlineAt: null,
        minTeamSize: null,
        maxTeamSize: null,
        featured: true,
      },
    }).expect(200);
    expect(response.body).toMatchObject({
      id: competitionId,
      verificationStatus: 'VERIFIED',
      title: 'Moderation source',
      description: '',
      coverImageUrl: null,
      locationLabel: null,
      mode: null,
      registrationDeadlineAt: null,
      minTeamSize: null,
      maxTeamSize: null,
      featured: true,
    });
    expect(await database.notification.count()).toBe(beforeCount);
  });

  it('accepts Unicode code-point boundaries and UTC timestamps', async () => {
    const response = await review({
      action: 'VERIFY',
      changes: {
        title: '🚀'.repeat(160),
        organizerName: '🌿'.repeat(160),
        description: '🎯'.repeat(3000),
        locationLabel: '🏠'.repeat(120),
        mode: 'HYBRID',
        coverImageUrl: 'https://example.org/cover.png',
        registrationDeadlineAt: '2027-01-01T00:00:00.123Z',
      },
    }).expect(200);
    expect([...response.body.title]).toHaveLength(160);
    expect([...response.body.description]).toHaveLength(3000);
    expect(response.body.registrationDeadlineAt).toBe('2027-01-01T00:00:00.123Z');
  });

  it('accepts a rejection reason at the Unicode code-point limit', async () => {
    const reason = '🚀'.repeat(500);
    const response = await review({ action: 'REJECT', reason }).expect(200);
    expect(response.body.reviewReason).toBe(reason);
  });

  it('rejects a proposal atomically, preserves history/chat and gives expiry precedence', async () => {
    const before = await snapshot();
    const response = await review({
      action: 'REJECT',
      reason: '  The source cannot be verified.  ',
    }).expect(200);
    expect(response.body).toMatchObject({
      id: competitionId,
      verificationStatus: 'REJECTED',
      reviewReason: 'The source cannot be verified.',
    });
    for (const id of [postIds[0]!, postIds[3]!]) {
      expect(await database.recruitmentPost.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'CLOSED',
        moderationClosedReason: 'COMPETITION_REJECTED',
      });
    }
    expect(
      await database.recruitmentPost.findUniqueOrThrow({ where: { id: postIds[2]! } }),
    ).toMatchObject({
      status: 'EXPIRED',
      moderationClosedReason: null,
    });
    expect(
      await database.recruitmentPost.findUniqueOrThrow({ where: { id: postIds[1]! } }),
    ).toEqual(before.posts.find(({ id }) => id === postIds[1]));
    const applications = await database.application.findMany({
      where: { postId: { in: postIds } },
    });
    for (const application of applications) {
      const original = before.applications.find(({ id }) => id === application.id)!;
      if (original.status !== 'PENDING') {
        expect(application).toEqual(original);
      } else if (application.postId === postIds[2]) {
        expect(application).toMatchObject({
          status: 'CLOSED',
          closedReason: 'POST_EXPIRED',
          resolvedAt: expiredAt,
        });
      } else {
        expect(application).toMatchObject({
          status: 'CLOSED',
          closedReason: 'COMPETITION_REJECTED',
          resolvedAt: now,
        });
      }
    }
    const after = await snapshot();
    expect(after.teams).toEqual(before.teams);
    expect(after.memberships).toEqual(before.memberships);
    expect(after.conversations).toEqual(before.conversations);
    expect(after.teamConversations).toEqual(before.teamConversations);
    expect(
      after.notifications.filter(
        ({ recruitmentPostId, type }) =>
          recruitmentPostId !== null &&
          postIds.includes(recruitmentPostId) &&
          type === 'COMPETITION_REJECTED',
      ),
    ).toHaveLength(2);
    for (const application of applications.filter(({ status }) => status === 'CLOSED')) {
      expect(
        after.notifications.filter(
          ({ applicationId, type }) =>
            applicationId === application.id && type === 'APPLICATION_CLOSED',
        ),
      ).toHaveLength(1);
    }
    await get(`/v1/competitions/${competitionId}`).expect(404);
    const detail = await get(`/v1/recruitment-posts/${postIds[0]}`).expect(200);
    expect(detail.body.competition.reviewReason).toBe('The source cannot be verified.');
    const conversation = after.teamConversations.find(({ teamId }) => teamId === teamIds[0])!;
    await get(`/v1/conversations/${conversation.conversationId}`, 'captain').expect(200);
    const publication = await publish().expect(409);
    expect(publication.body.code).toBe('COMPETITION_NOT_RECRUITABLE');
  });

  it('skips self-notifications when the administrator is one of the captains', async () => {
    await review({ action: 'VERIFY' }, competitionId, 'captain-admin').expect(200);
    expect(
      await database.notification.count({
        where: {
          recruitmentPostId: { in: postIds },
          type: 'COMPETITION_VERIFIED',
          recipientId: ID.users.binh,
        },
      }),
    ).toBe(0);
    expect(
      await database.notification.count({
        where: {
          recruitmentPostId: { in: postIds },
          type: 'COMPETITION_VERIFIED',
          recipientId: ID.users.ha,
        },
      }),
    ).toBe(1);
  });

  it.each([
    {
      action: 'VERIFY',
      changes: { title: 'Verified title', registrationDeadlineAt: '2027-01-01T00:00:00Z' },
    },
    { action: 'REJECT', reason: 'Rejected source' },
  ])(
    'replays the same recorded decision without changing effects or timestamps: %j',
    async (body) => {
      const first = await review(body).expect(200);
      const before = await snapshot();
      vi.setSystemTime(new Date(now.getTime() + 1000));
      const second = await review(body, competitionId, 'other-admin').expect(200);
      expect(second.body).toEqual(first.body);
      expect(await snapshot()).toEqual(before);
    },
  );

  it('makes repeated UPDATE a no-op and rejects conflicting decisions on resolved records', async () => {
    const body = { action: 'UPDATE', changes: { title: 'Updated title', featured: false } };
    await review(body, verifiedId).expect(200);
    const before = await snapshot();
    await review(body, verifiedId).expect(200);
    expect(await snapshot()).toEqual(before);
    for (const conflicting of [
      { action: 'VERIFY', changes: { title: 'Conflicting title' } },
      { action: 'REJECT', reason: 'Cannot reject a verified record' },
    ]) {
      const response = await review(conflicting, verifiedId).expect(409);
      expect(response.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
    }
    const pendingUpdate = await review(body).expect(409);
    expect(pendingUpdate.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
    await review({ action: 'REJECT', reason: 'Original reason' }).expect(200);
    for (const conflicting of [
      { action: 'VERIFY' },
      body,
      { action: 'REJECT', reason: 'Another reason' },
    ]) {
      const response = await review(conflicting).expect(409);
      expect(response.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
    }
  });

  it.each([ID.competitions.rejectedWinterJam, ID.competitions.mergedIcpcDuplicate])(
    'does not reopen or overwrite resolved history: %s',
    async (id) => {
      const before = await snapshot();
      const response = await review({ action: 'VERIFY' }, id).expect(409);
      expect(response.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each([{ minTeamSize: 4 }, { maxTeamSize: 3 }, { minTeamSize: 6, maxTeamSize: 5 }])(
    'rejects limits incompatible with the final range or any existing team: %j',
    async (changes) => {
      const before = await snapshot();
      const response = await review({ action: 'VERIFY', changes }).expect(422);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each([verifiedId, ID.competitions.pendingGreenIdeas])(
    'returns the ID of a pending or verified record with a duplicate normalized URL: %s',
    async (id) => {
      const duplicate = await database.competition.findUniqueOrThrow({ where: { id } });
      const before = await snapshot();
      const response = await review({
        action: 'VERIFY',
        changes: { officialUrl: `${duplicate.officialUrl}#fragment` },
      }).expect(409);
      expect(response.body).toMatchObject({
        code: 'COMPETITION_ALREADY_EXISTS',
        resource: { kind: 'COMPETITION', id },
      });
      expect(await snapshot()).toEqual(before);
    },
  );

  it('permits URL reuse from rejected history and does not treat the current record as a duplicate', async () => {
    const rejected = await database.competition.findUniqueOrThrow({
      where: { id: ID.competitions.rejectedWinterJam },
    });
    await review({ action: 'VERIFY', changes: { officialUrl: rejected.officialUrl } }).expect(200);
    await review({
      action: 'UPDATE',
      changes: { officialUrl: `${rejected.officialUrl}#updated` },
    }).expect(200);
    expect(
      (await database.competition.findUniqueOrThrow({ where: { id: competitionId } }))
        .normalizedOfficialUrl,
    ).toBe(rejected.normalizedOfficialUrl);
  });

  it.each([
    {},
    { action: 'OTHER' },
    { action: 'MERGE' },
    { action: 'UPDATE' },
    { action: 'UPDATE', changes: null },
    { action: 'VERIFY', changes: {} },
    { action: 'VERIFY', changes: [] },
    { action: 'VERIFY', changes: { unexpected: true } },
    { action: 'VERIFY', extra: true },
    { action: 'VERIFY', reason: 'Not allowed' },
    { action: 'REJECT' },
    { action: 'REJECT', reason: null },
    { action: 'REJECT', reason: ' ' },
    { action: 'REJECT', reason: 'x'.repeat(501) },
    { action: 'REJECT', reason: 'Rejected', changes: { title: 'No' } },
    { action: 'VERIFY', changes: { title: ' ' } },
    { action: 'VERIFY', changes: { title: null } },
    { action: 'VERIFY', changes: { title: '🚀'.repeat(161) } },
    { action: 'VERIFY', changes: { description: '\0' } },
    { action: 'VERIFY', changes: { description: null } },
    { action: 'VERIFY', changes: { organizerName: 'x'.repeat(161) } },
    { action: 'VERIFY', changes: { category: 'INVALID' } },
    { action: 'VERIFY', changes: { officialUrl: 'http://example.org/source' } },
    { action: 'VERIFY', changes: { officialUrl: 'not a URL' } },
    { action: 'VERIFY', changes: { officialUrl: 'https://user:password@example.org/source' } },
    { action: 'VERIFY', changes: { officialUrl: `https://example.org/${'é'.repeat(400)}` } },
    { action: 'VERIFY', changes: { coverImageUrl: 'http://example.org/cover.png' } },
    { action: 'VERIFY', changes: { locationLabel: ' ' } },
    { action: 'VERIFY', changes: { mode: 'INVALID' } },
    { action: 'VERIFY', changes: { registrationDeadlineAt: '2027-02-30T00:00:00Z' } },
    { action: 'VERIFY', changes: { registrationDeadlineAt: '2027-01-01T07:00:00+07:00' } },
    { action: 'VERIFY', changes: { minTeamSize: 0 } },
    { action: 'VERIFY', changes: { maxTeamSize: 32768 } },
    { action: 'VERIFY', changes: { maxTeamSize: '5' } },
    { action: 'VERIFY', changes: { featured: 'false' } },
  ])('validates the review request without changing data: %j', async (body) => {
    const before = await snapshot();
    const response = await review(body).expect(422);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED', errors: expect.any(Array) });
    expect(await snapshot()).toEqual(before);
  });

  it('distinguishes malformed IDs from missing competitions', async () => {
    const malformed = await review({ action: 'VERIFY' }, 'invalid').expect(400);
    expect(malformed.body.code).toBe('INVALID_REQUEST');
    const missing = await review({ action: 'VERIFY' }, randomUUID()).expect(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it.each(['VERIFY', 'REJECT'])(
    'serializes simultaneous identical %s decisions and records each event once',
    async (action) => {
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [competitionId],
      );
      const body = action === 'VERIFY' ? { action } : { action, reason: 'Rejected source' };
      const pending = Promise.all([
        review(body).then((response) => response),
        review(body, competitionId, 'other-admin').then((response) => response),
      ]);
      try {
        await waitForLockWaiters(2, 'WHERE competition_id = ');
        await lock.query('COMMIT');
        const responses = await pending;
        expect(responses.map(({ status }) => status)).toEqual([200, 200]);
        expect(responses[0]!.body).toEqual(responses[1]!.body);
        expect(
          await database.notification.count({
            where: {
              recruitmentPostId: { in: postIds },
              type: action === 'VERIFY' ? 'COMPETITION_VERIFIED' : 'COMPETITION_REJECTED',
            },
          }),
        ).toBe(2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await pending;
      }
    },
  );

  it('allows only one of two conflicting moderation decisions after real lock contention', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [competitionId],
    );
    const pending = Promise.all([
      review({ action: 'VERIFY' }).then((response) => response),
      review({ action: 'REJECT', reason: 'Rejected source' }).then((response) => response),
    ]);
    try {
      await waitForLockWaiters(2, 'WHERE competition_id = ');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
        'COMPETITION_REVIEW_RESOLVED',
      );
      expect(
        await database.notification.count({
          where: {
            recruitmentPostId: { in: postIds },
            type: { in: ['COMPETITION_VERIFIED', 'COMPETITION_REJECTED'] },
          },
        }),
      ).toBe(2);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('checks expiration after waiting for a team lock', async () => {
    const deadline = new Date(now.getTime() + 1000);
    await database.recruitmentPost.update({
      where: { id: postIds[0]! },
      data: { closesAt: deadline },
    });
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
      teamIds[0]!,
    ]);
    const pending = review({ action: 'REJECT', reason: 'Rejected source' }).then(
      (response) => response,
    );
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE competition_id');
      vi.setSystemTime(deadline);
      await lock.query('COMMIT');
      expect((await pending).status).toBe(200);
      expect(
        await database.application.findUniqueOrThrow({
          where: { postId_applicantId: { postId: postIds[0]!, applicantId: ID.users.an } },
        }),
      ).toMatchObject({ closedReason: 'POST_EXPIRED', resolvedAt: deadline });
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('does not deadlock with publication waiting behind a rejection', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
      teamIds[0]!,
    ]);
    const moderation = review({ action: 'REJECT', reason: 'Rejected source' }).then(
      (response) => response,
    );
    let publication: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE competition_id');
      publication = publish().then((response) => response);
      await waitForLockWaiters(1, 'FOR SHARE');
      await lock.query('COMMIT');
      expect((await moderation).status).toBe(200);
      const response = await publication;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('COMPETITION_NOT_RECRUITABLE');
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await moderation;
      await publication;
    }
  });

  it('includes a publication committed before rejection in the atomic closure and captain notification', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
      teamIds[0]!,
    ]);
    const publication = publish().then((response) => response);
    let moderation: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id');
      moderation = review({ action: 'REJECT', reason: 'Rejected source' }).then(
        (response) => response,
      );
      await waitForLockWaiters(1, 'WHERE competition_id = ');
      await lock.query('COMMIT');
      const created = await publication;
      expect(created.status).toBe(201);
      expect((await moderation).status).toBe(200);
      expect(
        await database.recruitmentPost.findUniqueOrThrow({ where: { id: created.body.id } }),
      ).toMatchObject({
        status: 'CLOSED',
        moderationClosedReason: 'COMPETITION_REJECTED',
      });
      expect(
        await database.notification.count({
          where: {
            recipientId: ID.users.binh,
            recruitmentPostId: created.body.id,
            type: 'COMPETITION_REJECTED',
          },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await publication;
      await moderation;
    }
  });

  it('serializes competing official URL corrections across different competitions', async () => {
    const url = 'https://example.org/moderation-common';
    const lock = await blocker('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `competition-source-url:${url}`,
    ]);
    const pending = Promise.all([
      review({ action: 'VERIFY', changes: { officialUrl: url } }).then((response) => response),
      review({ action: 'UPDATE', changes: { officialUrl: url } }, verifiedId).then(
        (response) => response,
      ),
    ]);
    try {
      await waitForLockWaiters(2, 'pg_advisory_xact_lock');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
        code: 'COMPETITION_ALREADY_EXISTS',
        resource: {
          kind: 'COMPETITION',
          id: responses.find(({ status }) => status === 200)!.body.id,
        },
      });
      expect(await database.competition.count({ where: { normalizedOfficialUrl: url } })).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rechecks the corrected team size limits when new-team publication was waiting', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [verifiedId],
    );
    const moderation = review(
      {
        action: 'UPDATE',
        changes: { maxTeamSize: 3 },
      },
      verifiedId,
    ).then((response) => response);
    let publication: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'WHERE competition_id = ');
      publication = publish(
        teamIds[0]!,
        {
          newTeam: { competitionId: verifiedId, name: 'New team', targetTeamSize: 4 },
          post: {
            role: 'New role',
            slotsTotal: 1,
            description: 'New publication',
            requiredSkills: [],
            commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
            closesAt: '2027-02-01T00:00:00Z',
          },
        },
        'new-captain',
      ).then((response) => response);
      await waitForLockWaiters(1, 'FOR SHARE');
      await lock.query('COMMIT');
      expect((await moderation).status).toBe(200);
      const response = await publication;
      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('newTeam.targetTeamSize');
      expect(await database.team.count({ where: { competitionId: verifiedId } })).toBe(0);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await moderation;
      await publication;
    }
  });

  it('shares the URL-before-competition lock order with concurrent proposal publication', async () => {
    const lock = await blocker('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `competition-source-url:${sourceUrl}`,
    ]);
    const pending = Promise.all([
      review({
        action: 'VERIFY',
        changes: { officialUrl: `${sourceUrl}#verified` },
      }).then((response) => response),
      publish(
        teamIds[0]!,
        {
          newTeam: {
            name: 'Proposal team',
            targetTeamSize: 3,
            competitionProposal: {
              title: 'Same source',
              organizerName: 'Another organizer',
              category: 'TECHNOLOGY',
              officialUrl: sourceUrl,
            },
          },
          post: {
            role: 'New role',
            slotsTotal: 1,
            description: 'New publication',
            requiredSkills: [],
            commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
            closesAt: '2027-02-01T00:00:00Z',
          },
        },
        'new-captain',
      ).then((response) => response),
    ]);
    try {
      await waitForLockWaiters(2, 'pg_advisory_xact_lock');
      await lock.query('COMMIT');
      const [moderation, publication] = await pending;
      expect(moderation!.status).toBe(200);
      expect([201, 409]).toContain(publication!.status);
      if (publication!.status === 409) {
        expect(publication!.body).toMatchObject({
          code: 'COMPETITION_ALREADY_EXISTS',
          resource: { kind: 'COMPETITION', id: competitionId },
        });
      } else {
        expect(publication!.body.competition.id).toBe(competitionId);
      }
      expect(
        await database.competition.count({
          where: {
            normalizedOfficialUrl: sourceUrl,
            verificationStatus: { in: ['PENDING_VERIFICATION', 'VERIFIED'] },
          },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it.each(['VERIFY', 'REJECT'])(
    'rolls back all %s effects if the captain notification fails',
    async (action) => {
      const before = await snapshot();
      await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_moderation_notification() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.type IN ('COMPETITION_VERIFIED', 'COMPETITION_REJECTED') THEN
          RAISE EXCEPTION 'injected moderation notification failure';
        END IF;
        RETURN NEW;
      END; $$;
    `);
      await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_moderation_notification BEFORE INSERT ON notification
      FOR EACH ROW EXECUTE FUNCTION fail_moderation_notification()
    `);
      const body =
        action === 'VERIFY'
          ? { action, changes: { title: 'Must roll back' } }
          : { action, reason: 'Must roll back' };
      try {
        await review(body).expect(500);
        expect(await snapshot()).toEqual(before);
      } finally {
        await database.$executeRawUnsafe(
          'DROP TRIGGER fail_moderation_notification ON notification',
        );
        await database.$executeRawUnsafe('DROP FUNCTION fail_moderation_notification()');
      }
      await review(body).expect(200);
    },
  );
});
