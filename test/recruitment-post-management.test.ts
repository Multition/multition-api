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
const deadline = new Date('2027-01-01T00:00:00Z');
const competitionId = '73000000-0000-4000-8000-000000000001';
const teamId = '73000000-0000-4000-8000-000000000002';
const postId = '73000000-0000-4000-8000-000000000003';
const otherPostId = '73000000-0000-4000-8000-000000000004';
const unprofiledUserId = randomUUID();

describe.runIf(Boolean(databaseUrl))('recruitment post management over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let createdDatabase = false;
  let isolatedUrl: string;
  const testDatabaseName = `multition_post_management_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${testDatabaseName}"`);
    createdDatabase = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${testDatabaseName}`;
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
    await database.team.deleteMany({ where: { id: teamId } });
    await database.competition.upsert({
      where: { id: competitionId },
      create: {
        id: competitionId,
        title: 'Post management',
        organizerName: 'Test organizer',
        category: 'TECHNOLOGY',
        officialUrl: 'https://example.org/post-management',
        normalizedOfficialUrl: 'https://example.org/post-management',
        verificationStatus: 'VERIFIED',
      },
      update: { verificationStatus: 'VERIFIED', reviewReason: null },
    });
    await database.team.create({
      data: {
        id: teamId,
        competitionId,
        name: 'Management fixture',
        targetTeamSize: 5,
        memberships: { create: { userId: ID.users.an, role: 'CAPTAIN' } },
      },
    });
    for (const id of [postId, otherPostId]) {
      await database.recruitmentPost.create({
        data: {
          id,
          teamId,
          role: 'Backend developer',
          slotsTotal: 1,
          description: 'Original description',
          commitmentMode: 'ONLINE',
          minHoursPerWeek: 3,
          maxHoursPerWeek: 6,
          goal: 'Original goal',
          closesAt: deadline,
          requiredSkills: { create: [{ skillName: 'TypeScript', position: 0 }] },
        },
      });
    }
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

  function write(operation: 'edit' | 'close', id = postId, token: string | null = 'an') {
    if (!app) {
      throw new Error('The test API was not started');
    }
    const endpoint = request(app.getHttpServer());
    const query =
      operation === 'edit'
        ? endpoint.patch(`/v1/recruitment-posts/${id}`)
        : endpoint.post(`/v1/recruitment-posts/${id}/close`);
    return token === null ? query : query.set('Authorization', `Bearer ${token}`);
  }

  async function apply(
    applicantId: string = ID.users.binh,
    status: 'PENDING' | 'WITHDRAWN' | 'REJECTED' | 'ACCEPTED' | 'CLOSED' = 'PENDING',
    id = postId,
  ) {
    return database.application.create({
      data: {
        postId: id,
        applicantId,
        status,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        closedReason: status === 'CLOSED' ? 'POST_CLOSED' : null,
        resolvedAt: status === 'PENDING' ? null : now,
      },
    });
  }

  async function lockTeam() {
    const client = new pg.Client({ connectionString: isolatedUrl });
    await client.connect();
    await client.query('BEGIN');
    await client.query('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [teamId]);
    return client;
  }

  async function waitForTeamWaiters(count: number) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await admin!.query<{ count: string }>(
        `SELECT count(*) FROM pg_stat_activity
          WHERE datname = $1 AND wait_event_type = 'Lock'
            AND query LIKE 'SELECT team_id FROM team WHERE team_id = %'`,
        [testDatabaseName],
      );
      if (Number(result.rows[0]!.count) >= count) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Expected ${count} HTTP transactions to wait for the team lock`);
  }

  it.each(['edit', 'close'] as const)(
    'requires authentication and onboarding: %s',
    async (operation) => {
      const missingToken = await write(operation, postId, null)
        .send({ description: 'Update' })
        .expect(401);
      expect(missingToken.body.code).toBe('UNAUTHENTICATED');
      await write(operation, postId, 'invalid').send({ description: 'Update' }).expect(401);
      const missingProfile = await write(operation, postId, 'new-member')
        .send({ description: 'Update' })
        .expect(403);
      expect(missingProfile.body.code).toBe('PROFILE_REQUIRED');
    },
  );

  it.each(['edit', 'close'] as const)('allows only the current captain: %s', async (operation) => {
    const outsider = await write(operation, postId, 'binh')
      .send({ description: 'Update' })
      .expect(403);
    expect(outsider.body.code).toBe('FORBIDDEN');
    await database.teamMembership.updateMany({
      where: { teamId, userId: ID.users.an },
      data: { endedAt: now },
    });
    const endedCaptain = await write(operation).send({ description: 'Update' }).expect(403);
    expect(endedCaptain.body.code).toBe('FORBIDDEN');
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } })).status,
    ).toBe('OPEN');
  });

  it.each(['edit', 'close'] as const)(
    'preserves shared errors for malformed and missing IDs: %s',
    async (operation) => {
      const malformed = await write(operation, 'invalid')
        .send({ description: 'Update' })
        .expect(400);
      expect(malformed.body.code).toBe('INVALID_REQUEST');
      const missing = await write(operation, randomUUID())
        .send({ description: 'Update' })
        .expect(404);
      expect(missing.body.code).toBe('NOT_FOUND');
    },
  );

  it('updates all editable fields, trims strings and returns the managed response', async () => {
    const response = await write('edit')
      .send({
        role: '  Product designer  ',
        slotsTotal: 2,
        description: '  New description  ',
        requiredSkills: [' Figma ', ' UX research '],
        commitment: { mode: 'HYBRID', minHoursPerWeek: 0, maxHoursPerWeek: 168 },
        goal: '  New goal  ',
        closesAt: '2027-02-01T00:00:00Z',
      })
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({
      id: postId,
      role: 'Product designer',
      slotsTotal: 2,
      slotsRemaining: 2,
      description: 'New description',
      requiredSkills: ['Figma', 'UX research'],
      commitment: { mode: 'HYBRID', minHoursPerWeek: 0, maxHoursPerWeek: 168 },
      goal: 'New goal',
      closesAt: '2027-02-01T00:00:00.000Z',
      status: 'OPEN',
      hasApplications: false,
      pendingApplicationCount: 0,
      updatedAt: now.toISOString(),
    });
    expect(response.body).not.toHaveProperty('viewer');
    expect(response.body).not.toHaveProperty('teamId');
    const record = await database.recruitmentPost.findUniqueOrThrow({
      where: { id: postId },
      include: { requiredSkills: { orderBy: { position: 'asc' } } },
    });
    expect(record.role).toBe('Product designer');
    expect(record.requiredSkills.map(({ skillName }) => skillName)).toEqual([
      'Figma',
      'UX research',
    ]);
  });

  it('preserves omitted fields and permits empty skills and a null goal', async () => {
    const response = await write('edit').send({ requiredSkills: [], goal: null }).expect(200);
    expect(response.body).toMatchObject({
      role: 'Backend developer',
      slotsTotal: 1,
      description: 'Original description',
      requiredSkills: [],
      goal: null,
      commitment: { mode: 'ONLINE', minHoursPerWeek: 3, maxHoursPerWeek: 6 },
      closesAt: deadline.toISOString(),
    });
    const emptyGoal = await write('edit').send({ goal: '   ' }).expect(200);
    expect(emptyGoal.body.goal).toBe('');
  });

  it('accepts a role and skill at their Unicode length limits', async () => {
    const role = 'a'.repeat(78) + '❤️';
    const requiredSkills = ['a'.repeat(46) + '❤️'];
    const response = await write('edit').send({ role, requiredSkills }).expect(200);
    expect(response.body).toMatchObject({ role, requiredSkills });
  });

  it.each([
    {},
    { role: null },
    { role: '   ' },
    { role: 'x'.repeat(81) },
    { role: 'a'.repeat(79) + '❤️' },
    { requiredSkills: ['a'.repeat(47) + '❤️'] },
    { goal: 'draft\0goal' },
    { slotsTotal: null },
    { slotsTotal: '2' },
    { slotsTotal: 0 },
    { slotsTotal: 1.5 },
    { description: null },
    { description: '   ' },
    { description: 'x'.repeat(3001) },
    { requiredSkills: null },
    { requiredSkills: 'TypeScript' },
    { requiredSkills: [' '] },
    { requiredSkills: [42] },
    { requiredSkills: ['x'.repeat(49)] },
    { requiredSkills: ['TypeScript', ' TypeScript '] },
    { requiredSkills: Array.from({ length: 13 }, (_, index) => `Skill ${index}`) },
    { commitment: null },
    { commitment: [] },
    { commitment: {} },
    { commitment: { mode: 'REMOTE', minHoursPerWeek: 3, maxHoursPerWeek: 6 } },
    { commitment: { mode: 'ONLINE', minHoursPerWeek: -1, maxHoursPerWeek: 6 } },
    { commitment: { mode: 'ONLINE', minHoursPerWeek: 3, maxHoursPerWeek: 169 } },
    { commitment: { mode: 'ONLINE', minHoursPerWeek: 6, maxHoursPerWeek: 3 } },
    { commitment: { mode: 'ONLINE', minHoursPerWeek: 3 } },
    { commitment: { mode: 'ONLINE', minHoursPerWeek: 3, maxHoursPerWeek: 6, extra: true } },
    { goal: 42 },
    { goal: 'x'.repeat(301) },
    { closesAt: null },
    { closesAt: 'invalid' },
    { closesAt: '2027-02-30T00:00:00Z' },
    { closesAt: '2027-01-01T07:00:00+07:00' },
    { closesAt: '20270101T000000Z' },
    { closesAt: '2027-01-01T00:00Z' },
    { closesAt: '2027-01-01T24:00:00Z' },
    { closesAt: '2027-01-01T00:00:60Z' },
    { closesAt: '2026-12-15T12:00:00Z' },
    { closesAt: '2026-12-15T11:59:59Z' },
    { status: 'CLOSED' },
  ])('rejects invalid patch fields without modifying the post: %j', async (body) => {
    const response = await write('edit')
      .send(body)
      .expect(422)
      .expect('Content-Type', /application\/problem\+json/);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: expect.any(Array),
      requestId: response.headers['x-request-id'],
    });
    const record = await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } });
    expect(record).toMatchObject({
      role: 'Backend developer',
      description: 'Original description',
      slotsTotal: 1,
    });
  });

  it.each(['PENDING', 'WITHDRAWN', 'REJECTED', 'ACCEPTED', 'CLOSED'] as const)(
    'locks role and seats after an application in any state: %s',
    async (status) => {
      await apply(ID.users.binh, status);
      for (const body of [{ role: 'New role' }, { slotsTotal: 2 }]) {
        const response = await write('edit').send(body).expect(409);
        expect(response.body.code).toBe('POST_FIELDS_LOCKED');
      }
      const allowed = await write('edit')
        .send({
          role: ' Backend developer ',
          slotsTotal: 1,
          description: 'Allowed update',
        })
        .expect(200);
      expect(allowed.body).toMatchObject({
        hasApplications: true,
        pendingApplicationCount: status === 'PENDING' ? 1 : 0,
        description: 'Allowed update',
      });
    },
  );

  it('enforces the remaining team capacity and releases seats after a decrease or close', async () => {
    const exceeded = await write('edit').send({ slotsTotal: 4 }).expect(409);
    expect(exceeded.body.code).toBe('TEAM_CAPACITY_EXCEEDED');
    await write('edit').send({ slotsTotal: 3 }).expect(200);
    await write('edit').send({ slotsTotal: 1 }).expect(200);
    await write('edit', otherPostId).send({ slotsTotal: 3 }).expect(200);
    await write('close', otherPostId).expect(200);
    await write('edit').send({ slotsTotal: 4 }).expect(200);
  });

  it('expires other open posts before calculating their reserved seats', async () => {
    await database.recruitmentPost.update({ where: { id: otherPostId }, data: { closesAt: now } });
    const application = await apply(ID.users.chi, 'PENDING', otherPostId);
    const response = await write('edit').send({ slotsTotal: 4 }).expect(200);
    expect(response.body.slotsTotal).toBe(4);
    const other = await database.recruitmentPost.findUniqueOrThrow({ where: { id: otherPostId } });
    expect(other.status).toBe('EXPIRED');
    expect(
      await database.application.findUniqueOrThrow({ where: { id: application.id } }),
    ).toMatchObject({
      status: 'CLOSED',
      closedReason: 'POST_EXPIRED',
      resolvedAt: now,
    });
  });

  it('serializes concurrent seat changes on different posts of the same team', async () => {
    const blocker = await lockTeam();
    const pending = Promise.all([
      write('edit')
        .send({ slotsTotal: 3 })
        .then((response) => response),
      write('edit', otherPostId)
        .send({ slotsTotal: 3 })
        .then((response) => response),
    ]);
    try {
      await waitForTeamWaiters(2);
      await blocker.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe(
        'TEAM_CAPACITY_EXCEEDED',
      );
      const seats = await database.recruitmentPost.aggregate({
        where: { teamId, status: 'OPEN' },
        _sum: { slotsTotal: true },
      });
      expect(seats._sum.slotsTotal).toBe(4);
    } finally {
      await blocker.query('ROLLBACK');
      await blocker.end();
      await pending;
    }
  });

  it('counts current members including the captain, but not ended memberships', async () => {
    const application = await apply(ID.users.binh, 'ACCEPTED', otherPostId);
    await database.recruitmentPost.update({
      where: { id: otherPostId },
      data: { status: 'FILLED', slotsFilled: 1 },
    });
    const membership = await database.teamMembership.create({
      data: {
        teamId,
        competitionId,
        userId: ID.users.binh,
        role: 'MEMBER',
        applicationId: application.id,
        endedAt: now,
      },
    });
    await write('edit').send({ slotsTotal: 4 }).expect(200);
    await write('edit').send({ slotsTotal: 1 }).expect(200);
    await database.teamMembership.update({ where: { id: membership.id }, data: { endedAt: null } });
    const exceeded = await write('edit').send({ slotsTotal: 4 }).expect(409);
    expect(exceeded.body.code).toBe('TEAM_CAPACITY_EXCEEDED');
  });

  it('rechecks application history after waiting for the write lock', async () => {
    const blocker = await lockTeam();
    const pending = write('edit')
      .send({ role: 'New role' })
      .then((response) => response);
    try {
      await waitForTeamWaiters(1);
      await apply();
      await blocker.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('POST_FIELDS_LOCKED');
    } finally {
      await blocker.query('ROLLBACK');
      await blocker.end();
      await pending;
    }
  });

  it('rechecks captain permission after waiting for the write lock', async () => {
    const blocker = await lockTeam();
    const pending = write('close').then((response) => response);
    try {
      await waitForTeamWaiters(1);
      await database.teamMembership.updateMany({
        where: { teamId, userId: ID.users.an },
        data: { endedAt: now },
      });
      await blocker.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('FORBIDDEN');
    } finally {
      await blocker.query('ROLLBACK');
      await blocker.end();
      await pending;
    }
  });

  it('returns the same closure under concurrent retries without duplicate notifications', async () => {
    const application = await apply();
    const blocker = await lockTeam();
    const pending = Promise.all([
      write('close').then((response) => response),
      write('close').then((response) => response),
    ]);
    try {
      await waitForTeamWaiters(2);
      await blocker.query('COMMIT');
      const responses = await pending;
      expect(responses.map(({ status }) => status)).toEqual([200, 200]);
      expect(responses[0]!.body).toEqual(responses[1]!.body);
      expect(await database.notification.count({ where: { applicationId: application.id } })).toBe(
        1,
      );
    } finally {
      await blocker.query('ROLLBACK');
      await blocker.end();
      await pending;
    }
  });

  it('does not process expiry when the caller is not the current captain', async () => {
    await database.recruitmentPost.update({ where: { id: postId }, data: { closesAt: now } });
    const application = await apply();
    const response = await write('close', postId, 'binh').expect(403);
    expect(response.body.code).toBe('FORBIDDEN');
    expect(
      (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } })).status,
    ).toBe('OPEN');
    expect(
      (await database.application.findUniqueOrThrow({ where: { id: application.id } })).status,
    ).toBe('PENDING');
    expect(await database.notification.count({ where: { applicationId: application.id } })).toBe(0);
  });

  it('closes only pending applications and sends each applicant one notification', async () => {
    const pendingA = await apply();
    const pendingB = await apply(ID.users.chi);
    const terminal = await apply(ID.users.dung, 'WITHDRAWN');
    const unrelated = await apply(ID.users.giang, 'PENDING', otherPostId);
    const response = await write('close').expect(200).expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({
      status: 'CLOSED',
      slotsRemaining: 0,
      hasApplications: true,
      pendingApplicationCount: 0,
      moderationClosedReason: null,
    });
    for (const application of [pendingA, pendingB]) {
      expect(
        await database.application.findUniqueOrThrow({ where: { id: application.id } }),
      ).toMatchObject({
        status: 'CLOSED',
        closedReason: 'POST_CLOSED',
        resolvedAt: now,
      });
    }
    expect(
      await database.application.findUniqueOrThrow({ where: { id: terminal.id } }),
    ).toMatchObject({
      status: 'WITHDRAWN',
      closedReason: null,
    });
    expect(
      (await database.application.findUniqueOrThrow({ where: { id: unrelated.id } })).status,
    ).toBe('PENDING');
    const notifications = await database.notification.findMany({
      where: { applicationId: { in: [pendingA.id, pendingB.id, terminal.id] } },
    });
    expect(notifications).toHaveLength(2);
    expect(notifications.map(({ recipientId }) => recipientId).sort()).toEqual(
      [ID.users.binh, ID.users.chi].sort(),
    );
    for (const notification of notifications) {
      expect(notification).toMatchObject({ type: 'APPLICATION_CLOSED', actorId: ID.users.an });
    }
    const repeated = await write('close').expect(200);
    expect(repeated.body).toEqual(response.body);
    expect(
      await database.notification.count({
        where: { applicationId: { in: [pendingA.id, pendingB.id] } },
      }),
    ).toBe(2);
  });

  it.each(['edit', 'close'] as const)(
    'commits expiry and notifications before rejecting a late request: %s',
    async (operation) => {
      const closesAt = new Date(now.getTime() - 1000);
      await database.recruitmentPost.update({ where: { id: postId }, data: { closesAt } });
      const application = await apply();
      const response = await write(operation)
        .send({ description: 'Cannot revive', closesAt: deadline.toISOString() })
        .expect(409);
      expect(response.body.code).toBe('POST_NOT_OPEN');
      expect(
        await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } }),
      ).toMatchObject({
        status: 'EXPIRED',
        description: 'Original description',
        closesAt,
      });
      expect(
        await database.application.findUniqueOrThrow({ where: { id: application.id } }),
      ).toMatchObject({
        status: 'CLOSED',
        closedReason: 'POST_EXPIRED',
        resolvedAt: closesAt,
      });
      const notifications = await database.notification.findMany({
        where: { applicationId: application.id },
      });
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({
        actorId: null,
        type: 'APPLICATION_CLOSED',
        recipientId: ID.users.binh,
      });
      await write(operation).send({ description: 'Cannot revive' }).expect(409);
      expect(await database.notification.count({ where: { applicationId: application.id } })).toBe(
        1,
      );
    },
  );

  it('checks the clock after waiting for the write lock, including the exact deadline', async () => {
    const blocker = await lockTeam();
    const pending = write('edit')
      .send({ description: 'Too late' })
      .then((response) => response);
    try {
      await waitForTeamWaiters(1);
      vi.setSystemTime(deadline);
      await blocker.query('COMMIT');
      const response = await pending;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('POST_NOT_OPEN');
      expect(
        (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } })).status,
      ).toBe('EXPIRED');
    } finally {
      await blocker.query('ROLLBACK');
      await blocker.end();
      await pending;
    }
  });

  it.each(['CLOSED', 'EXPIRED', 'FILLED'] as const)(
    'rejects editing a terminal post: %s',
    async (status) => {
      await database.recruitmentPost.update({
        where: { id: postId },
        data: { status, slotsFilled: status === 'FILLED' ? 1 : 0 },
      });
      const response = await write('edit').send({ description: 'Update' }).expect(409);
      expect(response.body.code).toBe('POST_NOT_OPEN');
    },
  );

  it.each(['EXPIRED', 'FILLED'] as const)('rejects closing a terminal post: %s', async (status) => {
    await database.recruitmentPost.update({
      where: { id: postId },
      data: { status, slotsFilled: status === 'FILLED' ? 1 : 0 },
    });
    const response = await write('close').expect(409);
    expect(response.body.code).toBe('POST_NOT_OPEN');
  });

  it('permits management while the competition is pending verification', async () => {
    await database.competition.update({
      where: { id: competitionId },
      data: { verificationStatus: 'PENDING_VERIFICATION' },
    });
    await write('edit').send({ description: 'Still recruitable' }).expect(200);
    await write('close').expect(200);
  });

  it('rolls back the post and applications if notification persistence fails', async () => {
    const application = await apply();
    await database.$executeRawUnsafe(`
      CREATE FUNCTION fail_management_notification() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected notification failure'; END; $$;
    `);
    await database.$executeRawUnsafe(`
      CREATE TRIGGER fail_management_notification BEFORE INSERT ON notification
      FOR EACH ROW EXECUTE FUNCTION fail_management_notification()
    `);
    try {
      await write('close').expect(500);
      expect(
        (await database.recruitmentPost.findUniqueOrThrow({ where: { id: postId } })).status,
      ).toBe('OPEN');
      expect(
        (await database.application.findUniqueOrThrow({ where: { id: application.id } })).status,
      ).toBe('PENDING');
      expect(await database.notification.count({ where: { applicationId: application.id } })).toBe(
        0,
      );
    } finally {
      await database.$executeRawUnsafe('DROP TRIGGER fail_management_notification ON notification');
      await database.$executeRawUnsafe('DROP FUNCTION fail_management_notification()');
    }
  });

  it('documents management, publication and messaging together', async () => {
    const response = await request(app!.getHttpServer()).get('/api-docs-json').expect(200);
    const edit = response.body.paths['/v1/recruitment-posts/{postId}'].patch;
    const close = response.body.paths['/v1/recruitment-posts/{postId}/close'].post;
    expect(edit.operationId).toBe('editRecruitmentPost');
    expect(edit.requestBody.content['application/json'].schema).toMatchObject({
      minProperties: 1,
      additionalProperties: false,
    });
    expect(edit.responses['200'].content['application/json'].schema.allOf[1].required).toEqual([
      'hasApplications',
      'pendingApplicationCount',
    ]);
    expect(close.operationId).toBe('closeRecruitmentPost');
    expect(close.responses['200']).toBeDefined();
    expect(response.body.paths['/v1/chat-requests'].post.operationId).toBe('sendChatRequest');
    expect(
      response.body.paths['/v1/conversations/{conversationId}/messages'].post.operationId,
    ).toBe('sendMessage');
    expect(response.body.paths['/v1/recruitment-posts'].post.operationId).toBe(
      'publishRecruitmentPost',
    );
  });
});
