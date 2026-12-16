import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEMO_IDS as ID } from '../prisma/demo-data.js';
import { startApi, type TestApi } from './helpers/api.js';

const paths = {
  myTeams: '/v1/me/teams',
  team: (id: string) => `/v1/teams/${id}`,
  posts: (id: string) => `/v1/teams/${id}/recruitment-posts`,
};
const { users, teams, competitions, memberships, posts, conversations } = ID;

describe.runIf(Boolean(process.env.DATABASE_URL))('team reads over HTTP', () => {
  let api: TestApi;
  let admin: pg.Client | undefined;
  let databaseCreated = false;
  const databaseName = `multition_teams_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    // Seed in a separate database so the team fixtures do not hold locks in other suites.
    admin = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    databaseCreated = true;

    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${databaseName}`;
    const client = new pg.Client({ connectionString: url.href });
    try {
      await client.connect();
      const migrations = new URL('../prisma/migrations/', import.meta.url);
      const entries = await readdir(migrations, { withFileTypes: true });
      const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
      for (const directory of directories) {
        await client.query(await readFile(new URL(`${directory}/migration.sql`, migrations), 'utf8'));
      }
    } finally {
      await client.end();
    }

    vi.stubEnv('DATABASE_URL', url.href);
    api = await startApi({ seedDemo: true });
  }, 30_000);

  afterAll(async () => {
    try {
      await api?.close();
      if (databaseCreated) await admin?.query(`DROP DATABASE "${databaseName}"`);
    } finally {
      await admin?.end();
      vi.unstubAllEnvs();
    }
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T02:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('requires authentication and a completed profile on all team reads', async () => {
    const withoutProfile = api.as(randomUUID());
    for (const path of [paths.myTeams, paths.team(teams.nova), paths.posts(teams.nova)]) {
      await request(api.app.getHttpServer()).get(path).expect(401).expect('WWW-Authenticate', 'Bearer');
      const response = await withoutProfile.get(path);
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('PROFILE_REQUIRED');
    }
  });

  it('lists only current memberships, including teams with a pending competition', async () => {
    const captain = await api.as(users.khanh).get(
      `${paths.myTeams}?role=CAPTAIN&competitionId=${competitions.pendingGreenIdeas}`,
    );
    expect(captain.status).toBe(200);
    expect(captain.body).toEqual({
      items: [expect.objectContaining({
        team: expect.objectContaining({
          id: teams.laXanh,
          competition: expect.objectContaining({ verificationStatus: 'PENDING_VERIFICATION' }),
        }),
        membership: expect.objectContaining({ id: memberships.laXanhKhanhCaptain, role: 'CAPTAIN' }),
        conversationId: conversations.laXanhTeam,
      })],
      nextCursor: null,
    });
    for (const [userId, query] of [
      [users.dat, ''],
      [users.chi, '?role=CAPTAIN'],
      [users.khanh, `?competitionId=${competitions.icpc}`],
    ] as const) {
      const response = await api.as(userId).get(paths.myTeams + query);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ items: [], nextCursor: null });
    }
  });

  it('validates team filters, limit and cursor through the shared response format', async () => {
    const caller = api.as(users.binh);
    for (const [query, status, code] of [
      ['?role=OTHER', 422, 'VALIDATION_FAILED'],
      ['?competitionId=invalid', 422, 'VALIDATION_FAILED'],
      ['?limit=51', 422, 'VALIDATION_FAILED'],
      ['?cursor=invalid', 400, 'INVALID_CURSOR'],
    ] as const) {
      const response = await caller.get(paths.myTeams + query);
      expect(response.status).toBe(status);
      expect(response.body).toMatchObject({ code, requestId: response.headers['x-request-id'] });
    }
  });

  it('shows the active roster, recruited role, chat ID and seat allowance to a current member', async () => {
    const response = await api.as(users.chi).get(paths.team(teams.nova));
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      team: { id: teams.nova, confirmedMemberCount: 3, targetTeamSize: 4 },
      membership: {
        id: memberships.novaChi,
        user: { id: users.chi },
        role: 'MEMBER',
        recruitedRole: 'Backend developer',
      },
      conversationId: conversations.novaTeam,
      members: [
        { id: memberships.novaBinhCaptain, role: 'CAPTAIN', recruitedRole: null },
        { id: memberships.novaChi, role: 'MEMBER' },
        { id: memberships.novaDung, role: 'MEMBER' },
      ],
      openReservedSeats: 1,
      availableToPublish: 0,
    });
    const roster = await api.as(users.ngoc).get(paths.team(teams.bitwise));
    expect(roster.body.members.map(({ user }: { user: { id: string } }) => user.id)).toEqual([users.ngoc]);
  });

  it('hides the team and managed history from former members and outsiders', async () => {
    for (const [userId, team] of [
      [users.dat, teams.bitwise],
      [users.an, teams.nova],
      [users.binh, randomUUID()],
    ] as const) {
      for (const path of [paths.team(team), paths.posts(team)]) {
        const response = await api.as(userId).get(path);
        expect(response.status).toBe(404);
        expect(response.body.code).toBe('NOT_FOUND');
      }
    }
    const member = await api.as(users.chi).get(paths.posts(teams.nova));
    expect(member.status).toBe(403);
    expect(member.body.code).toBe('FORBIDDEN');
  });

  it('pages managed posts with the application counts and scopes the cursor to its query', async () => {
    const caller = api.as(users.binh);
    const path = paths.posts(teams.nova);
    const first = await caller.get(`${path}?limit=1`);
    expect(first.status).toBe(200);
    expect(first.body.items).toEqual([expect.objectContaining({
      id: posts.novaMobileOpen, status: 'OPEN', slotsRemaining: 1,
      hasApplications: true, pendingApplicationCount: 2,
    })]);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const cursor = first.body.nextCursor as string;
    const second = await caller.get(`${path}?limit=1&cursor=${cursor}`);
    expect(second.body).toEqual({
      items: [expect.objectContaining({
        id: posts.novaBackendFilled, status: 'FILLED', slotsRemaining: 0,
        hasApplications: true, pendingApplicationCount: 0,
      })],
      nextCursor: null,
    });
    const changedStatus = await caller.get(`${path}?limit=1&status=OPEN&cursor=${cursor}`);
    expect(changedStatus.status).toBe(400);
    expect(changedStatus.body.code).toBe('INVALID_CURSOR');
    const teamCursor = await caller.get(`${paths.myTeams}?limit=1&cursor=${cursor}`);
    expect(teamCursor.status).toBe(400);
    expect(teamCursor.body.code).toBe('INVALID_CURSOR');
  });

  it('filters by effective status at the deadline without writing during reads', async () => {
    const caller = api.as(users.son);
    const path = paths.posts(teams.domDom);
    const deadline = '2026-12-01T16:59:59Z';
    vi.setSystemTime(new Date(Date.parse(deadline) - 1));
    const before = await caller.get(`${path}?status=OPEN`);
    expect(before.body.items).toEqual([expect.objectContaining({
      id: posts.domDomDataExpired, status: 'OPEN', pendingApplicationCount: 1,
    })]);
    expect((await caller.get(paths.team(teams.domDom))).body.openReservedSeats).toBe(1);

    vi.setSystemTime(new Date(deadline));
    const expired = await caller.get(`${path}?status=EXPIRED`);
    expect(expired.body.items).toEqual([expect.objectContaining({
      id: posts.domDomDataExpired, status: 'EXPIRED', slotsRemaining: 0,
      hasApplications: true, pendingApplicationCount: 0,
    })]);
    expect((await caller.get(`${path}?status=OPEN`)).body.items).toEqual([]);
    expect((await caller.get(paths.team(teams.domDom))).body).toMatchObject({
      openReservedSeats: 0, availableToPublish: 3,
    });
    expect(await api.database.recruitmentPost.findUnique({ where: { id: posts.domDomDataExpired } }))
      .toMatchObject({ status: 'OPEN' });
    expect(await api.database.application.findUnique({ where: { id: ID.applications.datToDomDomPending } }))
      .toMatchObject({ status: 'PENDING' });
  });
});
