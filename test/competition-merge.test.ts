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
import type { ApplicationStatus, PostStatus } from '../src/generated/prisma/enums.js';

const databaseUrl = process.env.DATABASE_URL;
const now = new Date('2026-12-16T12:00:00Z');
const expiredAt = new Date(now.getTime() - 1000);
const sourceId = '81000000-0000-4000-8000-000000000001';
const canonicalId = '81000000-0000-4000-8000-000000000002';
const alternateId = '81000000-0000-4000-8000-000000000003';
const secondSourceId = '81000000-0000-4000-8000-000000000004';
const movingTeamId = '82000000-0000-4000-8000-000000000001';
const destinationTeamId = '82000000-0000-4000-8000-000000000002';
const postIds = {
  movingOpen: '83000000-0000-4000-8000-000000000001',
  movingHistory: '83000000-0000-4000-8000-000000000002',
  movingClosed: '83000000-0000-4000-8000-000000000003',
  movingExpired: '83000000-0000-4000-8000-000000000004',
  destinationOpen: '83000000-0000-4000-8000-000000000005',
  destinationExpired: '83000000-0000-4000-8000-000000000006',
  destinationHistory: '83000000-0000-4000-8000-000000000007',
};
const unprofiledId = randomUUID();

function publicationPost() {
  return {
    role: 'New role',
    slotsTotal: 1,
    description: 'Publication around merge',
    requiredSkills: [],
    commitment: { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2 },
    closesAt: '2027-02-01T00:00:00Z',
  };
}

describe.runIf(Boolean(databaseUrl))('competition merging over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let isolatedUrl: string;
  let createdDatabase = false;
  let movingConversationId: string;
  const databaseName = `multition_merge_${randomUUID().replaceAll('-', '')}`;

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
        captain: ID.users.an,
        'second-captain': ID.users.ha,
        'destination-captain': ID.users.binh,
        former: ID.users.dat,
        member: ID.users.chi,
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
          id: sourceId,
          title: 'Merge source',
          organizerName: 'Source organizer',
          category: 'TECHNOLOGY',
          officialUrl: 'https://example.org/merge-source',
          normalizedOfficialUrl: 'https://example.org/merge-source',
          minTeamSize: 2,
          maxTeamSize: 7,
        },
        ...[canonicalId, alternateId].map((id) => ({
          id,
          title: `Canonical ${id}`,
          organizerName: 'Canonical organizer',
          category: 'DESIGN' as const,
          officialUrl: `https://example.org/${id}`,
          normalizedOfficialUrl: `https://example.org/${id}`,
          verificationStatus: 'VERIFIED' as const,
          minTeamSize: 2,
          maxTeamSize: 4,
        })),
      ],
    });
    movingConversationId = await createTeam(sourceId, ID.users.an, 3, movingTeamId);
    await createTeam(canonicalId, ID.users.binh, 4, destinationTeamId);
    await createPost(movingTeamId, postIds.movingOpen);
    await createPost(movingTeamId, postIds.movingHistory, 'FILLED');
    await createPost(
      movingTeamId,
      postIds.movingClosed,
      'CLOSED',
      new Date('2027-02-01T00:00:00Z'),
      new Date(now.getTime() - 86_400_000),
    );
    await createPost(movingTeamId, postIds.movingExpired, 'OPEN', expiredAt);
    await createPost(destinationTeamId, postIds.destinationOpen, 'OPEN');
    await createPost(destinationTeamId, postIds.destinationExpired, 'OPEN', expiredAt);
    await createPost(destinationTeamId, postIds.destinationHistory, 'FILLED');
    const endedApplication = await apply(postIds.movingHistory, ID.users.dat, 'ACCEPTED');
    await database.teamMembership.create({
      data: {
        teamId: movingTeamId,
        competitionId: sourceId,
        userId: ID.users.dat,
        role: 'MEMBER',
        applicationId: endedApplication.id,
        joinedAt: endedApplication.resolvedAt!,
        endedAt: new Date(now.getTime() - 86_400_000),
      },
    });
    const accepted = await apply(postIds.destinationHistory, ID.users.chi, 'ACCEPTED');
    await database.teamMembership.create({
      data: {
        teamId: destinationTeamId,
        competitionId: canonicalId,
        userId: ID.users.chi,
        role: 'MEMBER',
        applicationId: accepted.id,
        joinedAt: accepted.resolvedAt!,
      },
    });
    for (const [postId, applicantId] of [
      [postIds.movingOpen, ID.users.chi],
      [postIds.movingOpen, ID.users.binh],
      [postIds.movingOpen, ID.users.giang],
      [postIds.movingExpired, ID.users.linh],
      [postIds.destinationOpen, ID.users.an],
      [postIds.destinationOpen, ID.users.dung],
      [postIds.destinationExpired, ID.users.an],
      [postIds.destinationExpired, ID.users.son],
    ]) {
      await apply(postId!, applicantId!);
    }
    await apply(postIds.movingOpen, ID.users.ngoc, 'WITHDRAWN');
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

  async function createTeam(
    competitionId: string,
    userId: string,
    targetTeamSize = 3,
    id: string = randomUUID(),
  ) {
    await database.team.create({
      data: {
        id,
        competitionId,
        name: `Team ${id}`,
        targetTeamSize,
        memberships: {
          create: { userId, role: 'CAPTAIN', joinedAt: new Date(now.getTime() - 7 * 86_400_000) },
        },
      },
    });
    const conversation = await database.conversation.create({ data: { kind: 'TEAM' } });
    await database.teamConversation.create({
      data: { teamId: id, conversationId: conversation.id },
    });
    return conversation.id;
  }

  function createPost(
    teamId: string,
    id: string = randomUUID(),
    status: PostStatus = 'OPEN',
    closesAt = new Date('2027-02-01T00:00:00Z'),
    createdAt = new Date(now.getTime() - 4 * 86_400_000),
  ) {
    return database.recruitmentPost.create({
      data: {
        id,
        teamId,
        role: `Merge role ${id}`,
        description: 'Merge fixture',
        status,
        slotsTotal: 1,
        slotsFilled: status === 'FILLED' ? 1 : 0,
        commitmentMode: 'ONLINE',
        minHoursPerWeek: 1,
        maxHoursPerWeek: 2,
        closesAt,
        createdAt,
        updatedAt: createdAt,
      },
    });
  }

  function apply(postId: string, applicantId: string, status: ApplicationStatus = 'PENDING') {
    return database.application.create({
      data: {
        postId,
        applicantId,
        status,
        createdAt: new Date(now.getTime() - 3 * 86_400_000),
        resolvedAt: status === 'PENDING' ? null : new Date(now.getTime() - 2 * 86_400_000),
      },
    });
  }

  function review(body: object, id = sourceId, token: string | null = 'admin') {
    const call = request(app!.getHttpServer()).patch(`/v1/admin/competitions/${id}`);
    if (token !== null) {
      call.set('Authorization', `Bearer ${token}`);
    }
    return call.send(body);
  }

  function merge(closeConflictingTeams?: boolean, id = sourceId, target = canonicalId) {
    return review({ action: 'MERGE', canonicalCompetitionId: target, closeConflictingTeams }, id);
  }

  function get(path: string, token = 'admin') {
    return request(app!.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  }

  function publish(
    body: object = { teamId: movingTeamId, post: publicationPost() },
    token = 'captain',
    key = randomUUID(),
  ) {
    return request(app!.getHttpServer())
      .post('/v1/recruitment-posts')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(body);
  }

  async function snapshot() {
    return {
      competitions: await database.competition.findMany({ orderBy: { id: 'asc' } }),
      teams: await database.team.findMany({ orderBy: { id: 'asc' } }),
      memberships: await database.teamMembership.findMany({ orderBy: { id: 'asc' } }),
      posts: await database.recruitmentPost.findMany({ orderBy: { id: 'asc' } }),
      applications: await database.application.findMany({ orderBy: { id: 'asc' } }),
      conversations: await database.conversation.findMany({ orderBy: { id: 'asc' } }),
      teamConversations: await database.teamConversation.findMany({ orderBy: { teamId: 'asc' } }),
      notifications: await database.notification.findMany({ orderBy: { id: 'asc' } }),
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

  async function addConflictingTeams() {
    const captainConflictId = randomUUID();
    const sizeConflictId = randomUUID();
    await createTeam(sourceId, ID.users.binh, 3, captainConflictId);
    await createTeam(sourceId, ID.users.khanh, 6, sizeConflictId);
    const captainPost = await createPost(captainConflictId);
    const sizePost = await createPost(sizeConflictId);
    await apply(captainPost.id, ID.users.phuong);
    await apply(sizePost.id, ID.users.linh);
    const expired = await createPost(sizeConflictId, randomUUID(), 'OPEN', expiredAt);
    await apply(expired.id, ID.users.giang);
    return { captainConflictId, sizeConflictId, captainPost, sizePost, expired };
  }

  it('requires authentication, a completed profile and administrator permission', async () => {
    const body = { action: 'MERGE', canonicalCompetitionId: canonicalId };
    const before = await snapshot();
    for (const token of [null, 'invalid']) {
      await review(body, sourceId, token).expect(401);
    }
    const profile = await review(body, sourceId, 'unprofiled-admin').expect(403);
    expect(profile.body.code).toBe('PROFILE_REQUIRED');
    for (const token of ['captain', 'member']) {
      const denied = await review(body, sourceId, token).expect(403);
      expect(denied.body.code).toBe('FORBIDDEN');
    }
    expect(await snapshot()).toEqual(before);
  });

  it('moves eligible teams and all membership history without replacing posts, applications or chat', async () => {
    const before = await snapshot();
    const response = await merge().expect(200).expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({
      id: sourceId,
      title: 'Merge source',
      verificationStatus: 'MERGED',
      mergedIntoCompetitionId: canonicalId,
      latestRecruitmentPost: null,
    });
    const after = await snapshot();
    expect(after.teams).toEqual(
      before.teams.map((team) =>
        team.id === movingTeamId ? { ...team, competitionId: canonicalId } : team,
      ),
    );
    expect(after.memberships).toEqual(
      before.memberships.map((membership) =>
        membership.teamId === movingTeamId
          ? { ...membership, competitionId: canonicalId }
          : membership,
      ),
    );
    expect(after.conversations).toEqual(before.conversations);
    expect(after.teamConversations).toEqual(before.teamConversations);
    expect(after.competitions.find(({ id }) => id === canonicalId)).toEqual(
      before.competitions.find(({ id }) => id === canonicalId),
    );
    expect(after.posts.map(({ id }) => id)).toEqual(before.posts.map(({ id }) => id));
    expect(after.applications.map(({ id }) => id)).toEqual(before.applications.map(({ id }) => id));
    const post = await get(`/v1/recruitment-posts/${postIds.movingOpen}`, 'captain').expect(200);
    expect(post.body).toMatchObject({
      id: postIds.movingOpen,
      status: 'OPEN',
      competition: { id: canonicalId, verificationStatus: 'VERIFIED' },
    });
    const team = await get(`/v1/teams/${movingTeamId}`, 'captain').expect(200);
    expect(team.body.team.competition.id).toBe(canonicalId);
    expect(team.body.conversationId).toBe(movingConversationId);
    await get(`/v1/conversations/${movingConversationId}`, 'captain').expect(200);
    await get(`/v1/conversations/${movingConversationId}`, 'former').expect(404);
    await get(`/v1/conversations/${movingConversationId}`, 'destination-captain').expect(404);
    await get(`/v1/competitions/${sourceId}`).expect(404);
    const search = await get(`/v1/recruitment-posts?competitionId=${canonicalId}`).expect(200);
    expect(search.body.items.map((item: { id: string }) => item.id)).toContain(postIds.movingOpen);
    const notice = after.notifications.filter(({ type }) => type === 'COMPETITION_MERGED');
    expect(notice).toMatchObject([
      { recipientId: ID.users.an, actorId: ID.users.ngoc, recruitmentPostId: postIds.movingClosed },
    ]);
  });

  it('closes only affected pending applications and preserves expiry reasons and final decisions', async () => {
    const before = await snapshot();
    await merge().expect(200);
    const after = await snapshot();
    for (const application of after.applications) {
      const original = before.applications.find(({ id }) => id === application.id)!;
      if (original.status !== 'PENDING') {
        expect(application).toEqual(original);
      } else if ([postIds.movingExpired, postIds.destinationExpired].includes(application.postId)) {
        expect(application).toMatchObject({
          status: 'CLOSED',
          closedReason: 'POST_EXPIRED',
          resolvedAt: expiredAt,
        });
      } else if (
        (application.postId === postIds.movingOpen &&
          [ID.users.chi, ID.users.binh].includes(application.applicantId)) ||
        (application.postId === postIds.destinationOpen && application.applicantId === ID.users.an)
      ) {
        expect(application).toMatchObject({
          status: 'CLOSED',
          closedReason: 'ALREADY_IN_TEAM',
          resolvedAt: now,
        });
      } else {
        expect(application).toEqual(original);
      }
      const notices = after.notifications.filter(
        ({ applicationId, type }) =>
          applicationId === application.id && type === 'APPLICATION_CLOSED',
      );
      const previousCount = before.notifications.filter(
        ({ applicationId, type }) =>
          applicationId === application.id && type === 'APPLICATION_CLOSED',
      ).length;
      const closedNow = application.status === 'CLOSED' && original.status === 'PENDING';
      expect(notices).toHaveLength(previousCount + (closedNow ? 1 : 0));
    }
    expect(after.posts.find(({ id }) => id === postIds.movingOpen)?.status).toBe('OPEN');
    expect(after.posts.find(({ id }) => id === postIds.destinationOpen)?.status).toBe('OPEN');
    expect(after.posts.find(({ id }) => id === postIds.movingHistory)?.slotsFilled).toBe(1);
  });

  it('moves multiple eligible teams and closes the incoming captains’ pending destination applications', async () => {
    const secondTeam = randomUUID();
    await createTeam(sourceId, ID.users.ha, 4, secondTeam);
    const secondPost = await createPost(secondTeam);
    const application = await apply(postIds.destinationOpen, ID.users.ha);
    await merge().expect(200);
    expect(
      (await database.team.findUniqueOrThrow({ where: { id: secondTeam } })).competitionId,
    ).toBe(canonicalId);
    expect(
      await database.application.findUniqueOrThrow({ where: { id: application.id } }),
    ).toMatchObject({
      status: 'CLOSED',
      closedReason: 'ALREADY_IN_TEAM',
    });
    expect(
      await database.notification.count({
        where: {
          type: 'COMPETITION_MERGED',
          recruitmentPostId: secondPost.id,
          recipientId: ID.users.ha,
        },
      }),
    ).toBe(1);
  });

  it.each([undefined, false])(
    'reports conflicts without changing any data unless closure is confirmed: %s',
    async (confirm) => {
      await addConflictingTeams();
      const before = await snapshot();
      const response = await merge(confirm).expect(409);
      expect(response.body.code).toBe('COMPETITION_MERGE_CONFLICT');
      expect(await snapshot()).toEqual(before);
    },
  );

  it('moves compatible teams and closes only conflicting recruitment after confirmation', async () => {
    const conflict = await addConflictingTeams();
    const before = await snapshot();
    const response = await merge(true).expect(200);
    expect(response.body).toMatchObject({
      verificationStatus: 'MERGED',
      mergedIntoCompetitionId: canonicalId,
    });
    expect([conflict.captainConflictId, conflict.sizeConflictId]).toContain(
      response.body.latestRecruitmentPost.team.id,
    );
    const after = await snapshot();
    for (const id of [conflict.captainConflictId, conflict.sizeConflictId]) {
      expect(after.teams.find((team) => team.id === id)?.competitionId).toBe(sourceId);
      expect(after.memberships.filter(({ teamId }) => teamId === id)).toEqual(
        before.memberships.filter(({ teamId }) => teamId === id),
      );
    }
    expect(after.teams.find(({ id }) => id === movingTeamId)?.competitionId).toBe(canonicalId);
    for (const post of [conflict.captainPost, conflict.sizePost]) {
      expect(after.posts.find(({ id }) => id === post.id)).toMatchObject({
        status: 'CLOSED',
        moderationClosedReason: 'COMPETITION_MERGE_CONFLICT',
      });
      expect(after.applications.find(({ postId }) => postId === post.id)).toMatchObject({
        status: 'CLOSED',
        closedReason: 'COMPETITION_MERGE_CONFLICT',
        resolvedAt: now,
      });
    }
    expect(after.posts.find(({ id }) => id === conflict.expired.id)).toMatchObject({
      status: 'EXPIRED',
      moderationClosedReason: null,
    });
    expect(after.applications.find(({ postId }) => postId === conflict.expired.id)).toMatchObject({
      closedReason: 'POST_EXPIRED',
      resolvedAt: expiredAt,
    });
    expect(after.teamConversations).toEqual(before.teamConversations);
    expect(after.notifications.filter(({ type }) => type === 'COMPETITION_MERGED')).toHaveLength(3);
    const denied = await publish(
      { teamId: conflict.captainConflictId, post: publicationPost() },
      'destination-captain',
    ).expect(409);
    expect(denied.body.code).toBe('COMPETITION_NOT_RECRUITABLE');
  });

  it('detects a captain who is an ordinary member of a destination team', async () => {
    const application = await apply(postIds.destinationHistory, ID.users.an, 'ACCEPTED');
    await database.teamMembership.create({
      data: {
        teamId: destinationTeamId,
        competitionId: canonicalId,
        userId: ID.users.an,
        role: 'MEMBER',
        applicationId: application.id,
        joinedAt: application.resolvedAt!,
      },
    });
    const before = await snapshot();
    const response = await merge().expect(409);
    expect(response.body.code).toBe('COMPETITION_MERGE_CONFLICT');
    expect(await snapshot()).toEqual(before);
  });

  it('can complete a confirmed merge with all teams retained for history', async () => {
    await database.team.update({ where: { id: movingTeamId }, data: { targetTeamSize: 5 } });
    await merge(true).expect(200);
    expect(
      (await database.team.findUniqueOrThrow({ where: { id: movingTeamId } })).competitionId,
    ).toBe(sourceId);
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postIds.movingOpen } }))
        .moderationClosedReason,
    ).toBe('COMPETITION_MERGE_CONFLICT');
  });

  it('accepts unknown destination size limits and a source with no teams', async () => {
    await database.competition.update({
      where: { id: canonicalId },
      data: { minTeamSize: null, maxTeamSize: null },
    });
    await database.team.update({ where: { id: movingTeamId }, data: { targetTeamSize: 7 } });
    await merge().expect(200);
    await database.competition.create({
      data: {
        id: secondSourceId,
        title: 'Empty source',
        organizerName: 'Source organizer',
        category: 'OTHER',
        officialUrl: 'https://example.org/empty-source',
        normalizedOfficialUrl: 'https://example.org/empty-source',
      },
    });
    const before = await snapshot();
    await merge(false, secondSourceId).expect(200);
    const after = await snapshot();
    expect(after.teams).toEqual(before.teams);
    expect(after.notifications).toEqual(before.notifications);
  });

  it('replays the same destination without repeating effects and rejects a conflicting destination', async () => {
    const first = await merge().expect(200);
    const before = await snapshot();
    vi.setSystemTime(new Date(now.getTime() + 1000));
    const replay = await merge(true).expect(200);
    expect(replay.body).toEqual(first.body);
    expect(await snapshot()).toEqual(before);
    for (const body of [
      { action: 'MERGE', canonicalCompetitionId: alternateId },
      { action: 'VERIFY' },
      { action: 'REJECT', reason: 'Another decision' },
    ]) {
      const response = await review(body).expect(409);
      expect(response.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
    }
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    {},
    { action: 'MERGE' },
    { action: 'MERGE', canonicalCompetitionId: null },
    { action: 'MERGE', canonicalCompetitionId: 'invalid' },
    { action: 'MERGE', canonicalCompetitionId: sourceId.toUpperCase() },
    { action: 'MERGE', canonicalCompetitionId: canonicalId, closeConflictingTeams: 'true' },
    { action: 'MERGE', canonicalCompetitionId: canonicalId, closeConflictingTeams: null },
    { action: 'MERGE', canonicalCompetitionId: canonicalId, changes: { title: 'Not allowed' } },
    { action: 'MERGE', canonicalCompetitionId: canonicalId, reason: 'Not allowed' },
    { action: 'MERGE', canonicalCompetitionId: canonicalId, extra: true },
    { action: 'VERIFY', canonicalCompetitionId: canonicalId },
    { action: 'REJECT', reason: 'Rejected', closeConflictingTeams: false },
  ])('validates the exact merge input without changing data: %j', async (body) => {
    const before = await snapshot();
    const response = await review(body).expect(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ID.competitions.pendingGreenIdeas,
    ID.competitions.rejectedWinterJam,
    ID.competitions.mergedIcpcDuplicate,
  ])('requires a verified destination: %s', async (target) => {
    const before = await snapshot();
    const response = await merge(false, sourceId, target).expect(422);
    expect(response.body.errors[0].field).toBe('canonicalCompetitionId');
    expect(await snapshot()).toEqual(before);
  });

  it('distinguishes missing records and resolved sources', async () => {
    await merge(false, randomUUID()).expect(404);
    await merge(false, sourceId, randomUUID()).expect(404);
    for (const id of [canonicalId, ID.competitions.rejectedWinterJam]) {
      const response = await merge(false, id, alternateId).expect(409);
      expect(response.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
    }
  });

  it('serializes identical merges and records each notification only once', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [sourceId],
    );
    const pending = Promise.all([merge().then((r) => r), merge().then((r) => r)]);
    try {
      await waitForLockWaiters(2, 'FROM competition');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status)).toEqual([200, 200]);
      expect(responses[0]!.body).toEqual(responses[1]!.body);
      expect(await database.notification.count({ where: { type: 'COMPETITION_MERGED' } })).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('allows only one destination when competing merges resolve the same source', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [sourceId],
    );
    const pending = Promise.all([
      merge().then((r) => r),
      merge(false, sourceId, alternateId).then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'FROM competition');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
        'COMPETITION_REVIEW_RESOLVED',
      );
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('serializes merges from two sources whose captain is the same person', async () => {
    await database.competition.create({
      data: {
        id: secondSourceId,
        title: 'Second source',
        organizerName: 'Source organizer',
        category: 'OTHER',
        officialUrl: 'https://example.org/second-source',
        normalizedOfficialUrl: 'https://example.org/second-source',
      },
    });
    const secondTeam = randomUUID();
    await createTeam(secondSourceId, ID.users.an, 3, secondTeam);
    await createPost(secondTeam);
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [canonicalId],
    );
    const pending = Promise.all([
      merge().then((r) => r),
      merge(false, secondSourceId).then((r) => r),
    ]);
    try {
      await waitForLockWaiters(2, 'FROM competition');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
        'COMPETITION_MERGE_CONFLICT',
      );
      expect(
        await database.teamMembership.count({
          where: { competitionId: canonicalId, userId: ID.users.an, endedAt: null },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it.each([false, true])(
    'restarts publication/replay against the moved team after waiting on the source: replay=%s',
    async (replay) => {
      const key = randomUUID();
      const body = { teamId: movingTeamId, post: publicationPost() };
      const original = replay ? await publish(body, 'captain', key).expect(201) : null;
      const lock = await blocker(
        'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
        [canonicalId],
      );
      const moderation = merge().then((r) => r);
      let publication: Promise<request.Response> | undefined;
      try {
        await waitForLockWaiters(1, 'FROM competition');
        publication = publish(body, 'captain', key).then((r) => r);
        await waitForLockWaiters(1, 'FOR SHARE');
        await lock.query('COMMIT');
        expect((await moderation).status).toBe(200);
        const response = await publication;
        expect(response.status).toBe(replay ? 200 : 201);
        expect(response.body.competition.id).toBe(canonicalId);
        if (original) {
          expect(response.body.id).toBe(original.body.id);
        }
        expect(await database.idempotencyRecord.count({ where: { key } })).toBe(1);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
        await moderation;
        await publication;
      }
    },
  );

  it('preserves expiry precedence when a merge waits until the deadline', async () => {
    const deadline = new Date(now.getTime() + 1000);
    await database.recruitmentPost.update({
      where: { id: postIds.movingOpen },
      data: { closesAt: deadline },
    });
    const lock = await blocker('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [
      movingTeamId,
    ]);
    const pending = merge().then((r) => r);
    try {
      await waitForLockWaiters(1, 'SELECT team_id FROM team WHERE competition_id IN');
      vi.setSystemTime(deadline);
      await lock.query('COMMIT');
      expect((await pending).status).toBe(200);
      expect(
        await database.application.findUniqueOrThrow({
          where: { postId_applicantId: { postId: postIds.movingOpen, applicantId: ID.users.chi } },
        }),
      ).toMatchObject({ closedReason: 'POST_EXPIRED', resolvedAt: deadline });
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('does not deadlock when a moved team’s source sorts after the destination', async () => {
    await database.competition.create({
      data: {
        id: secondSourceId,
        title: 'Second source',
        organizerName: 'Source organizer',
        category: 'OTHER',
        officialUrl: 'https://example.org/second-source',
        normalizedOfficialUrl: 'https://example.org/second-source',
      },
    });
    const secondTeam = randomUUID();
    await createTeam(secondSourceId, ID.users.ha, 3, secondTeam);
    await createPost(secondTeam);
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [secondSourceId],
    );
    const moderation = merge(false, secondSourceId).then((response) => response);
    let publication: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'FROM competition');
      publication = publish({ teamId: secondTeam, post: publicationPost() }, 'second-captain').then(
        (response) => response,
      );
      await waitForLockWaiters(1, 'FOR SHARE');
      await lock.query('COMMIT');
      expect((await moderation).status).toBe(200);
      const response = await publication;
      expect(response.status).toBe(201);
      expect(response.body.competition.id).toBe(canonicalId);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await moderation;
      await publication;
    }
  });

  it('prevents a new destination team for the same captain when the merge commits first', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [canonicalId],
    );
    const moderation = merge().then((response) => response);
    let publication: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'FROM competition');
      publication = publish({
        newTeam: { competitionId: canonicalId, name: 'Competing team', targetTeamSize: 3 },
        post: publicationPost(),
      }).then((response) => response);
      await waitForLockWaiters(1, 'FOR SHARE');
      await lock.query('COMMIT');
      expect((await moderation).status).toBe(200);
      const response = await publication;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('ALREADY_IN_TEAM');
      expect(
        await database.teamMembership.count({
          where: { userId: ID.users.an, competitionId: canonicalId, endedAt: null },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await moderation;
      await publication;
    }
  });

  it('rechecks captain membership when new-team publication commits before the merge', async () => {
    const lock = await blocker(
      'SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE',
      [ID.users.an],
    );
    const publication = publish({
      newTeam: { competitionId: canonicalId, name: 'Competing team', targetTeamSize: 3 },
      post: publicationPost(),
    }).then((response) => response);
    let moderation: Promise<request.Response> | undefined;
    try {
      await waitForLockWaiters(1, 'FOR NO KEY UPDATE');
      moderation = merge().then((response) => response);
      await waitForLockWaiters(1, 'FROM competition');
      await lock.query('COMMIT');
      expect((await publication).status).toBe(201);
      const response = await moderation;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('COMPETITION_MERGE_CONFLICT');
      expect(
        (await database.team.findUniqueOrThrow({ where: { id: movingTeamId } })).competitionId,
      ).toBe(sourceId);
      expect(
        (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postIds.movingExpired } }))
          .status,
      ).toBe('OPEN');
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await publication;
      await moderation;
    }
  });

  it('records only one outcome when merge, verify and reject compete for a pending source', async () => {
    const lock = await blocker(
      'SELECT competition_id FROM competition WHERE competition_id = $1 FOR UPDATE',
      [sourceId],
    );
    const pending = Promise.all([
      merge().then((response) => response),
      review({ action: 'VERIFY' }).then((response) => response),
      review({ action: 'REJECT', reason: 'Rejected source' }).then((response) => response),
    ]);
    try {
      await waitForLockWaiters(3, 'FROM competition');
      await lock.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
      for (const response of responses.filter(({ status }) => status === 409)) {
        expect(response.body.code).toBe('COMPETITION_REVIEW_RESOLVED');
      }
      expect(
        await database.notification.count({
          where: {
            recipientId: ID.users.an,
            type: { in: ['COMPETITION_MERGED', 'COMPETITION_VERIFIED', 'COMPETITION_REJECTED'] },
          },
        }),
      ).toBe(1);
    } finally {
      await lock.query('ROLLBACK');
      await lock.end();
      await pending;
    }
  });

  it('rolls back moved teams, membership history, closures and notifications if merge notification fails', async () => {
    await addConflictingTeams();
    const before = await snapshot();
    await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_merge_notification() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.type = 'COMPETITION_MERGED' THEN
          RAISE EXCEPTION 'injected merge notification failure';
        END IF;
        RETURN NEW;
      END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_merge_notification BEFORE INSERT ON notification
      FOR EACH ROW EXECUTE FUNCTION fail_merge_notification()
    `);
    try {
      await merge(true).expect(500);
      expect(await snapshot()).toEqual(before);
    } finally {
      await database.$executeRawUnsafe('DROP TRIGGER fail_merge_notification ON notification');
      await database.$executeRawUnsafe('DROP FUNCTION fail_merge_notification()');
    }
    await merge(true).expect(200);
  });
});
