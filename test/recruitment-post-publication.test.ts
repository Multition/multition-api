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
const competitionId = '74000000-0000-4000-8000-000000000001';
const teamId = '74000000-0000-4000-8000-000000000002';
const postId = '74000000-0000-4000-8000-000000000003';
const proposalUrl = 'https://example.org/publication-proposal';
const unprofiledUserId = randomUUID();

function postInput() {
  return {
    role: '  Backend developer  ',
    slotsTotal: 1,
    description: '  Publication fixture  ',
    requiredSkills: [' TypeScript ', ' PostgreSQL '],
    commitment: { mode: 'ONLINE', minHoursPerWeek: 3, maxHoursPerWeek: 6 },
    closesAt: '2027-01-01T00:00:00Z',
  };
}

function existingBody() {
  return { teamId, post: postInput() };
}

function newTeamBody() {
  return {
    newTeam: { competitionId, name: '  Publication team  ', targetTeamSize: 3 },
    post: postInput(),
  };
}

function proposalBody(officialUrl = proposalUrl) {
  return {
    newTeam: {
      name: 'Proposal team',
      targetTeamSize: 3,
      competitionProposal: {
        title: 'Publication proposal',
        organizerName: 'Original organizer',
        category: 'TECHNOLOGY',
        officialUrl,
      },
    },
    post: postInput(),
  };
}

describe.runIf(Boolean(databaseUrl))('recruitment publication over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let isolatedUrl: string;
  let createdDatabase = false;
  const databaseName = `multition_publication_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    createdDatabase = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${databaseName}`;
    isolatedUrl = url.href;
    const client = new pg.Client({ connectionString: isolatedUrl });
    await client.connect();
    try {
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
      const userId =
        token === 'new-member' ? unprofiledUserId : ID.users[token as keyof typeof ID.users];
      return userId ? { userId, canModerateCompetitions: false } : null;
    });
    await seedDemoData(database);
    await app.listen(0, '127.0.0.1');
  }, 30_000);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    // This database belongs only to this file; keep seed records and recreate publication fixtures.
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
        title: 'Publication competition',
        organizerName: 'Test organizer',
        category: 'TECHNOLOGY',
        officialUrl: 'https://example.org/publication',
        normalizedOfficialUrl: 'https://example.org/publication',
        verificationStatus: 'VERIFIED',
        minTeamSize: 2,
        maxTeamSize: 5,
      },
    });
    await database.team.create({
      data: {
        id: teamId,
        competitionId,
        name: 'Existing publication team',
        targetTeamSize: 3,
        memberships: { create: { userId: ID.users.an, role: 'CAPTAIN', joinedAt: now } },
      },
    });
    const post = postInput();
    await database.recruitmentPost.create({
      data: {
        id: postId,
        teamId,
        role: 'Original role',
        slotsTotal: 1,
        description: 'Existing post',
        commitmentMode: 'ONLINE',
        minHoursPerWeek: 3,
        maxHoursPerWeek: 6,
        closesAt: new Date(post.closesAt),
        createdAt: now,
        updatedAt: now,
      },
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

  function publish(
    body: object = existingBody(),
    token: string | null = 'an',
    key: string | null = randomUUID(),
  ) {
    if (!app) {
      throw new Error('The test API was not started');
    }
    const call = request(app.getHttpServer()).post('/v1/recruitment-posts');
    if (token !== null) {
      call.set('Authorization', `Bearer ${token}`);
    }
    if (key !== null) {
      call.set('Idempotency-Key', key);
    }
    return call.send(body);
  }

  function get(path: string, token = 'an') {
    if (!app) {
      throw new Error('The test API was not started');
    }
    return request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  }

  async function apply(
    id = postId,
    applicantId: string = ID.users.binh,
    status: 'PENDING' | 'WITHDRAWN' = 'PENDING',
  ) {
    return database.application.create({
      data: {
        postId: id,
        applicantId,
        status,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        resolvedAt: status === 'PENDING' ? null : now,
      },
    });
  }

  async function counts() {
    return {
      teams: await database.team.count(),
      memberships: await database.teamMembership.count(),
      conversations: await database.conversation.count(),
      teamConversations: await database.teamConversation.count(),
      posts: await database.recruitmentPost.count(),
      competitions: await database.competition.count(),
      notifications: await database.notification.count(),
      keys: await database.idempotencyRecord.count(),
    };
  }

  async function blocker(sql: string, parameters: string[]) {
    const client = new pg.Client({ connectionString: isolatedUrl });
    await client.connect();
    await client.query('BEGIN');
    await client.query(sql, parameters);
    return client;
  }

  async function waitForLockWaiters(count: number, queryPrefix: string) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await admin!.query<{ count: string }>(
        `SELECT count(*) FROM pg_stat_activity WHERE datname = $1
          AND wait_event_type = 'Lock' AND query LIKE $2`,
        [databaseName, `${queryPrefix}%`],
      );
      if (Number(result.rows[0]!.count) >= count) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Expected ${count} blocked transactions for ${queryPrefix}`);
  }

  it('requires authentication, onboarding and a valid idempotency key', async () => {
    const unauthenticated = await publish(existingBody(), null).expect(401);
    expect(unauthenticated.body.code).toBe('UNAUTHENTICATED');
    await publish(existingBody(), 'invalid').expect(401);
    const profile = await publish(existingBody(), 'new-member').expect(403);
    expect(profile.body.code).toBe('PROFILE_REQUIRED');
    for (const key of [null, '', 'not-a-uuid']) {
      const response = await publish(existingBody(), 'an', key).expect(400);
      expect(response.body.code).toBe('INVALID_REQUEST');
    }
  });

  it('publishes for an existing team without creating another team or conversation', async () => {
    const before = await counts();
    const response = await publish().expect(201).expect('Cache-Control', 'no-store');
    expect(response.headers.location).toBe(`/v1/recruitment-posts/${response.body.id}`);
    expect(response.body).toMatchObject({
      role: 'Backend developer',
      description: 'Publication fixture',
      requiredSkills: ['TypeScript', 'PostgreSQL'],
      team: { id: teamId },
      competition: { id: competitionId },
      captain: { id: ID.users.an },
      status: 'OPEN',
      slotsTotal: 1,
      slotsFilled: 0,
      slotsRemaining: 1,
      confirmedMemberCount: 1,
      targetTeamSize: 3,
      hasApplications: false,
      pendingApplicationCount: 0,
      goal: null,
    });
    const after = await counts();
    expect(after).toEqual({ ...before, posts: before.posts + 1, keys: before.keys + 1 });
    const detail = await get(`/v1/recruitment-posts/${response.body.id}`).expect(200);
    expect(detail.body.id).toBe(response.body.id);
  });

  it('atomically creates a new team, captain, team conversation and first post', async () => {
    const before = await counts();
    const response = await publish(newTeamBody(), 'binh').expect(201);
    expect(response.body).toMatchObject({
      team: { name: 'Publication team' },
      captain: { id: ID.users.binh },
      confirmedMemberCount: 1,
      targetTeamSize: 3,
    });
    const after = await counts();
    expect(after).toEqual({
      ...before,
      teams: before.teams + 1,
      memberships: before.memberships + 1,
      conversations: before.conversations + 1,
      teamConversations: before.teamConversations + 1,
      posts: before.posts + 1,
      keys: before.keys + 1,
    });
    const conversation = await database.teamConversation.findUniqueOrThrow({
      where: { teamId: response.body.team.id },
    });
    const chat = await get(`/v1/conversations/${conversation.conversationId}`, 'binh').expect(200);
    expect(chat.body).toMatchObject({ kind: 'TEAM', team: { id: response.body.team.id } });
    await get(`/v1/conversations/${conversation.conversationId}`, 'chi').expect(404);
  });

  it('publishes a pending proposal immediately to Search but not the verified catalog', async () => {
    const response = await publish(proposalBody(), 'binh').expect(201);
    const id: string = response.body.competition.id;
    expect(response.body.competition).toMatchObject({
      verificationStatus: 'PENDING_VERIFICATION',
      title: 'Publication proposal',
    });
    const list = await get('/v1/recruitment-posts?q=Publication%20proposal').expect(200);
    expect(list.body.items.map((item: { id: string }) => item.id)).toContain(response.body.id);
    await get(`/v1/competitions/${id}`).expect(404);
    await get(`/v1/recruitment-posts?competitionId=${id}`).expect(404);
    const detail = await get(`/v1/recruitment-posts/${response.body.id}`, 'chi').expect(200);
    expect(detail.body.viewer).toEqual({ applicationId: null, applyBlockedReason: null });
  });

  it('reuses a pending URL without changing its original proposal data', async () => {
    const first = await publish(
      proposalBody('https://EXAMPLE.org:443/publication-proposal#first'),
      'binh',
    ).expect(201);
    const secondBody = proposalBody(`${proposalUrl}#second`);
    secondBody.newTeam.competitionProposal.title = 'Do not overwrite the original';
    const second = await publish(secondBody, 'chi').expect(201);
    expect(second.body.competition.id).toBe(first.body.competition.id);
    expect(second.body.competition.title).toBe('Publication proposal');
    expect(
      await database.competition.count({ where: { normalizedOfficialUrl: proposalUrl } }),
    ).toBe(1);
  });

  it('returns the verified competition ID for a duplicate source and creates no resources', async () => {
    const before = await counts();
    const response = await publish(
      proposalBody('https://EXAMPLE.org:443/publication#fragment'),
      'binh',
    ).expect(409);
    expect(response.body).toMatchObject({
      code: 'COMPETITION_ALREADY_EXISTS',
      resource: { kind: 'COMPETITION', id: competitionId },
    });
    expect(await counts()).toEqual(before);
  });

  it.each(['REJECTED', 'MERGED'] as const)(
    'does not reuse inactive proposal history: %s',
    async (verificationStatus) => {
      const history = await database.competition.create({
        data: {
          title: 'Historical proposal',
          organizerName: 'Historical organizer',
          category: 'OTHER',
          officialUrl: proposalUrl,
          normalizedOfficialUrl: proposalUrl,
          verificationStatus,
          reviewReason: verificationStatus === 'REJECTED' ? 'Rejected history' : null,
          mergedIntoCompetitionId: verificationStatus === 'MERGED' ? competitionId : null,
        },
      });
      const response = await publish(proposalBody(), 'binh').expect(201);
      expect(response.body.competition.id).not.toBe(history.id);
      expect(
        (await database.competition.findUniqueOrThrow({ where: { id: history.id } }))
          .verificationStatus,
      ).toBe(verificationStatus);
    },
  );

  it('checks current captain permission and missing teams', async () => {
    const denied = await publish(existingBody(), 'binh').expect(403);
    expect(denied.body.code).toBe('FORBIDDEN');
    const missing = await publish({ ...existingBody(), teamId: randomUUID() }).expect(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it.each([
    ID.competitions.pendingGreenIdeas,
    ID.competitions.rejectedWinterJam,
    ID.competitions.mergedIcpcDuplicate,
    randomUUID(),
  ])('requires a verified competition when creating by ID: %s', async (id) => {
    const body = newTeamBody();
    body.newTeam.competitionId = id;
    const response = await publish(body, 'binh').expect(404);
    expect(response.body.code).toBe('NOT_FOUND');
  });

  it.each(['REJECTED', 'MERGED'] as const)(
    'rejects a new post for an inactive existing team competition: %s',
    async (verificationStatus) => {
      await database.competition.update({
        where: { id: competitionId },
        data: {
          verificationStatus,
          reviewReason: verificationStatus === 'REJECTED' ? 'Rejected' : null,
          mergedIntoCompetitionId: verificationStatus === 'MERGED' ? ID.competitions.icpc : null,
        },
      });
      const response = await publish().expect(409);
      expect(response.body.code).toBe('COMPETITION_NOT_RECRUITABLE');
    },
  );

  it('allows publication on an existing team with a pending competition', async () => {
    await database.competition.update({
      where: { id: competitionId },
      data: { verificationStatus: 'PENDING_VERIFICATION' },
    });
    await publish().expect(201);
  });

  it('checks team size bounds and remaining capacity including the captain', async () => {
    const tooLarge = newTeamBody();
    tooLarge.newTeam.targetTeamSize = 6;
    const invalidSize = await publish(tooLarge, 'binh').expect(422);
    expect(invalidSize.body.errors[0].field).toBe('newTeam.targetTeamSize');
    const tooSmall = newTeamBody();
    tooSmall.newTeam.competitionId = ID.competitions.icpc;
    tooSmall.newTeam.targetTeamSize = 2;
    await publish(tooSmall, 'binh').expect(422);
    const body = newTeamBody();
    body.post.slotsTotal = 3;
    const exceeded = await publish(body, 'binh').expect(409);
    expect(exceeded.body.code).toBe('TEAM_CAPACITY_EXCEEDED');
    body.post.slotsTotal = 2;
    await publish(body, 'binh').expect(201);
  });

  it('prevents a second active membership but permits a new team after leaving', async () => {
    const duplicate = await publish(newTeamBody(), 'an').expect(409);
    expect(duplicate.body.code).toBe('ALREADY_IN_TEAM');
    const first = await publish(newTeamBody(), 'binh').expect(201);
    await database.teamMembership.updateMany({
      where: { teamId: first.body.team.id, userId: ID.users.binh },
      data: { endedAt: now },
    });
    await publish(newTeamBody(), 'binh').expect(201);
    expect(
      await database.teamMembership.count({
        where: { userId: ID.users.binh, competitionId, endedAt: null },
      }),
    ).toBe(1);
  });

  it('closes only the new captain’s other pending applications in the same competition', async () => {
    const pending = await apply();
    const unrelated = await apply(postId, ID.users.chi);
    const otherCompetition = await apply(ID.posts.gieoFinanceOpen);
    const response = await publish(newTeamBody(), 'binh').expect(201);
    expect(response.body.confirmedMemberCount).toBe(1);
    expect(
      await database.application.findUniqueOrThrow({ where: { id: pending.id } }),
    ).toMatchObject({
      status: 'CLOSED',
      closedReason: 'ALREADY_IN_TEAM',
      resolvedAt: now,
    });
    expect(
      (await database.application.findUniqueOrThrow({ where: { id: unrelated.id } })).status,
    ).toBe('PENDING');
    expect(
      await database.application.findUniqueOrThrow({ where: { id: otherCompetition.id } }),
    ).toEqual(otherCompetition);
    expect(
      await database.notification.findMany({ where: { applicationId: pending.id } }),
    ).toMatchObject([{ type: 'APPLICATION_CLOSED', actorId: null, recipientId: ID.users.binh }]);
  });

  it('processes expired posts before applying the new membership closure reason', async () => {
    const closesAt = new Date(now.getTime() - 1000);
    await database.recruitmentPost.update({ where: { id: postId }, data: { closesAt } });
    const applicant = await apply();
    const otherApplicant = await apply(postId, ID.users.chi);
    await publish(newTeamBody(), 'binh').expect(201);
    for (const application of [applicant, otherApplicant]) {
      expect(
        await database.application.findUniqueOrThrow({ where: { id: application.id } }),
      ).toMatchObject({
        status: 'CLOSED',
        closedReason: 'POST_EXPIRED',
        resolvedAt: closesAt,
      });
    }
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } })).status,
    ).toBe('EXPIRED');
  });

  it('releases expired reservations when publishing for an existing team', async () => {
    await database.recruitmentPost.update({ where: { id: postId }, data: { closesAt: now } });
    const application = await apply();
    const body = existingBody();
    body.post.slotsTotal = 2;
    await publish(body).expect(201);
    expect(
      (await database.application.findUniqueOrThrow({ where: { id: application.id } }))
        .closedReason,
    ).toBe('POST_EXPIRED');
  });

  it.each([
    {},
    { teamId },
    { teamId, newTeam: newTeamBody().newTeam, post: postInput() },
    { post: postInput() },
    { teamId: null, post: postInput() },
    { teamId: 'bad', post: postInput() },
    { newTeam: null, post: postInput() },
    { newTeam: {}, post: postInput() },
    { newTeam: { name: 'Team', targetTeamSize: 3 }, post: postInput() },
    {
      newTeam: {
        ...newTeamBody().newTeam,
        competitionProposal: proposalBody().newTeam.competitionProposal,
      },
      post: postInput(),
    },
    { newTeam: { ...newTeamBody().newTeam, targetTeamSize: 1 }, post: postInput() },
    { newTeam: { ...newTeamBody().newTeam, targetTeamSize: 32768 }, post: postInput() },
    { newTeam: { ...newTeamBody().newTeam, name: ' ' }, post: postInput() },
    { newTeam: { ...newTeamBody().newTeam, name: 'x'.repeat(101) }, post: postInput() },
    { teamId, post: null },
    { teamId, post: [] },
    { teamId, post: {} },
    { teamId, post: { ...postInput(), role: null } },
    { teamId, post: { ...postInput(), role: ' ' } },
    { teamId, post: { ...postInput(), role: 'a'.repeat(79) + '❤️' } },
    { teamId, post: { ...postInput(), requiredSkills: ['a'.repeat(47) + '❤️'] } },
    { teamId, post: { ...postInput(), goal: 'draft\0goal' } },
    { teamId, post: { ...postInput(), slotsTotal: '1' } },
    { teamId, post: { ...postInput(), slotsTotal: 0 } },
    { teamId, post: { ...postInput(), requiredSkills: ['TypeScript', ' TypeScript '] } },
    { teamId, post: { ...postInput(), requiredSkills: null } },
    {
      teamId,
      post: { ...postInput(), requiredSkills: Array.from({ length: 13 }, (_, i) => `Skill ${i}`) },
    },
    { teamId, post: { ...postInput(), commitment: null } },
    { teamId, post: { ...postInput(), commitment: {} } },
    {
      teamId,
      post: {
        ...postInput(),
        commitment: { mode: 'ONLINE', minHoursPerWeek: 7, maxHoursPerWeek: 6 },
      },
    },
    { teamId, post: { ...postInput(), goal: 42 } },
    { teamId, post: { ...postInput(), closesAt: now.toISOString() } },
    { teamId, post: { ...postInput(), closesAt: '2027-02-30T00:00:00Z' } },
    { teamId, post: { ...postInput(), closesAt: '2027-01-01T24:00:00Z' } },
    { teamId, post: { ...postInput(), closesAt: '2027-01-01T07:00:00+07:00' } },
    { ...existingBody(), extra: true },
  ])('validates the full request and rolls back invalid publication: %j', async (body) => {
    const before = await counts();
    const response = await publish(body).expect(422);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED', errors: expect.any(Array) });
    expect(await counts()).toEqual(before);
  });

  it.each(['http://example.org/contest', 'not a url', 'https://user:password@example.org/contest'])(
    'rejects unsupported source URLs: %s',
    async (url) => {
      const response = await publish(proposalBody(url), 'binh').expect(422);
      expect(response.body.errors[0].field).toBe('newTeam.competitionProposal.officialUrl');
    },
  );

  it('replays the same raw JSON and key without duplicate resources or notifications', async () => {
    const application = await apply();
    const key = randomUUID();
    const body = newTeamBody();
    const created = await publish(body, 'binh', key).expect(201);
    const before = await counts();
    const replay = await publish({ post: body.post, newTeam: body.newTeam }, 'binh', key).expect(
      200,
    );
    expect(replay.body).toEqual(created.body);
    expect(replay.headers.location).toBeUndefined();
    expect(await counts()).toEqual(before);
    expect(await database.notification.count({ where: { applicationId: application.id } })).toBe(1);
    const changed = await publish(
      {
        ...body,
        post: { ...body.post, role: body.post.role.trim() },
      },
      'binh',
      key,
    ).expect(409);
    expect(changed.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('replays the current closed or expired post instead of publishing again', async () => {
    const key = randomUUID();
    const body = existingBody();
    // Stay within the shared 24-hour replay window when advancing to the deadline.
    body.post.closesAt = new Date(now.getTime() + 3_600_000).toISOString();
    const created = await publish(body, 'an', key).expect(201);
    await request(app!.getHttpServer())
      .post(`/v1/recruitment-posts/${created.body.id}/close`)
      .set('Authorization', 'Bearer an')
      .expect(200);
    const closed = await publish(body, 'an', key).expect(200);
    expect(closed.body).toMatchObject({ id: created.body.id, status: 'CLOSED', slotsRemaining: 0 });
    const expiryKey = randomUUID();
    const next = await publish(body, 'an', expiryKey).expect(201);
    const application = await apply(next.body.id);
    vi.setSystemTime(new Date(body.post.closesAt));
    const expired = await publish(body, 'an', expiryKey).expect(200);
    expect(expired.body).toMatchObject({
      status: 'EXPIRED',
      slotsRemaining: 0,
      pendingApplicationCount: 0,
    });
    expect(
      (await database.application.findUniqueOrThrow({ where: { id: application.id } }))
        .closedReason,
    ).toBe('POST_EXPIRED');
  });

  it('rechecks current permission on replay', async () => {
    const key = randomUUID();
    const body = existingBody();
    await publish(body, 'an', key).expect(201);
    await database.teamMembership.updateMany({
      where: { teamId, userId: ID.users.an },
      data: { endedAt: now },
    });
    const replay = await publish(body, 'an', key).expect(403);
    expect(replay.body.code).toBe('FORBIDDEN');
  });

  it('serializes publications on the last remaining team seat', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const pending = Promise.all([publish().then((r) => r), publish().then((r) => r)]);
    try {
      await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id = ');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
        'TEAM_CAPACITY_EXCEEDED',
      );
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('shares the team allowance lock with seat edits', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const pending = Promise.all([
      publish().then((r) => r),
      request(app!.getHttpServer())
        .patch(`/v1/recruitment-posts/${postId}`)
        .set('Authorization', 'Bearer an')
        .send({ slotsTotal: 2 })
        .then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'SELECT team_id FROM team WHERE team_id = ');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.filter(({ status }) => status === 200 || status === 201)).toHaveLength(1);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
        'TEAM_CAPACITY_EXCEEDED',
      );
      const seats = await database.recruitmentPost.aggregate({
        where: { teamId, status: 'OPEN' },
        _sum: { slotsTotal: true },
      });
      expect(seats._sum.slotsTotal).toBe(2);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('serializes two new teams for the same caller and competition', async () => {
    const lock = await blocker(
      'SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE',
      [ID.users.binh],
    );
    const pending = Promise.all([
      publish(newTeamBody(), 'binh').then((r) => r),
      publish(newTeamBody(), 'binh').then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'SELECT user_id FROM user_profile WHERE user_id = ');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe('ALREADY_IN_TEAM');
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('reuses one pending competition under simultaneous proposals with different keys', async () => {
    const lock = await blocker('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `competition-source-url:${proposalUrl}`,
    ]);
    const pending = Promise.all([
      publish(proposalBody(), 'binh').then((r) => r),
      publish(proposalBody(`${proposalUrl}#fragment`), 'chi').then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'SELECT pg_advisory_xact_lock(');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status)).toEqual([201, 201]);
      expect(responses[0]!.body.competition.id).toBe(responses[1]!.body.competition.id);
      expect(
        await database.competition.count({ where: { normalizedOfficialUrl: proposalUrl } }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('returns REQUEST_IN_PROGRESS for an in-flight duplicate then permits replay', async () => {
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const key = randomUUID();
    const body = existingBody();
    const pending = publish(body, 'an', key).then((r) => r);
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id = ');
      const duplicate = await publish(body, 'an', key).expect(409);
      expect(duplicate.body.code).toBe('REQUEST_IN_PROGRESS');
      await lock.query('COMMIT');
      expect((await pending).status).toBe(201);
      await publish(body, 'an', key).expect(200);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('validates the deadline after waiting for the team lock', async () => {
    const body = existingBody();
    body.post.closesAt = new Date(now.getTime() + 1000).toISOString();
    const before = await counts();
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    const pending = publish(body).then((response) => response);
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE team_id = ');
      vi.setSystemTime(new Date(body.post.closesAt));
      await lock.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('post.closesAt');
      expect(await counts()).toEqual(before);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rolls back proposals, teams, chat, memberships, applications and retry records on publication failure', async () => {
    const application = await apply();
    const before = await counts();
    await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_publication() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected publication failure'; END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_publication BEFORE INSERT ON recruitment_post
      FOR EACH ROW EXECUTE FUNCTION fail_publication()
    `);
    try {
      await publish(newTeamBody(), 'binh').expect(500);
      expect(await counts()).toEqual(before);
      expect(
        (await database.application.findUniqueOrThrow({ where: { id: application.id } })).status,
      ).toBe('PENDING');
      await publish(proposalBody(), 'binh').expect(500);
      expect(await counts()).toEqual(before);
    } finally {
      await database.$executeRawUnsafe('DROP TRIGGER fail_publication ON recruitment_post');
      await database.$executeRawUnsafe('DROP FUNCTION fail_publication()');
    }
  });

  it('documents the complete publication request, retry header and response codes', async () => {
    const response = await get('/api-docs-json').expect(200);
    const operation = response.body.paths['/v1/recruitment-posts'].post;
    expect(operation.operationId).toBe('publishRecruitmentPost');
    expect(operation.parameters).toContainEqual(
      expect.objectContaining({
        in: 'header',
        name: 'Idempotency-Key',
        required: true,
      }),
    );
    expect(operation.requestBody.content['application/json'].schema.oneOf).toHaveLength(2);
    expect(operation.responses['201'].headers.Location).toBeDefined();
    expect(operation.responses['200']).toBeDefined();
  });
});
