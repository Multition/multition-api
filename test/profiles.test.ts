import 'reflect-metadata';
import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../openapi/generated/mvp-v1.js';
import { DEMO_IDS } from '../prisma/demo-data.js';
import { seedDemoData } from '../prisma/demo-seed.js';
import type { DatabaseService } from '../src/database.service.js';

type ProfileInput = components['schemas']['ProfileInput'];

const databaseUrl = process.env.DATABASE_URL;
const ownerId = randomUUID();
const unprofiledUserId = randomUUID();
const minimalProfile: ProfileInput = {
  displayName: 'Nguyễn An',
  school: null,
  bio: null,
  desiredRole: null,
  availability: null,
  goal: null,
  skills: [],
  interests: [],
  evidence: [],
};

function fullProfile(): ProfileInput {
  return {
    displayName: 'Nguyễn An',
    school: 'HCMUT',
    bio: 'Sinh viên yêu thích thiết kế sản phẩm.',
    desiredRole: 'UI/UX Designer',
    availability: { mode: 'ONLINE', minHoursPerWeek: 6, maxHoursPerWeek: 8 },
    goal: 'Hoàn thiện sản phẩm demo.',
    skills: ['User research', 'Figma'],
    interests: ['TECHNOLOGY', 'DESIGN'],
    evidence: [
      {
        kind: 'PROJECT',
        label: 'Project Z',
        description: 'First item',
        url: 'https://example.org/z',
      },
      { kind: 'GITHUB', label: 'Project A', url: 'https://example.org/a' },
    ],
  };
}

describe.runIf(Boolean(databaseUrl))('profiles and onboarding over HTTP', () => {
  let app: INestApplication | undefined;
  let database: DatabaseService;
  let admin: pg.Client | undefined;
  let createdDatabase = false;
  let isolatedUrl: string;
  const testDatabaseName = `multition_profiles_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${testDatabaseName}"`);
    createdDatabase = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${testDatabaseName}`;
    isolatedUrl = url.href;
    const migrationClient = new pg.Client({ connectionString: isolatedUrl });
    await migrationClient.connect();
    try {
      const migrations = new URL('../prisma/migrations/', import.meta.url);
      const entries = await readdir(migrations, { withFileTypes: true });
      const directories = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      for (const directory of directories) {
        await migrationClient.query(
          await readFile(new URL(`${directory}/migration.sql`, migrations), 'utf8'),
        );
      }
    } finally {
      await migrationClient.end();
    }

    vi.stubEnv('DATABASE_URL', isolatedUrl);
    vi.stubEnv('LOG_LEVEL', 'silent');
    const { createApp } = await import('../src/app.js');
    const { DatabaseService: DatabaseProvider } = await import('../src/database.service.js');
    const { SupabaseTokenVerifier } = await import('../src/auth/supabase-token-verifier.js');
    app = await createApp();
    database = app.get<DatabaseService>(DatabaseProvider);
    vi.spyOn(app.get(SupabaseTokenVerifier), 'verify').mockImplementation(async (token) => {
      const subjects: Record<string, string> = {
        owner: ownerId,
        'owner-uppercase': ownerId.toUpperCase(),
        reader: DEMO_IDS.users.an,
        unprofiled: unprofiledUserId,
      };
      const userId = subjects[token];
      return userId ? { userId, canModerateCompetitions: false } : null;
    });
    await seedDemoData(database);
    await app.listen(0, '127.0.0.1');
  }, 30_000);

  beforeEach(async () => {
    await database.userProfile.deleteMany({ where: { userId: ownerId } });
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

  function save(body: object | string = minimalProfile, token: string | null = 'owner') {
    const call = request(app!.getHttpServer())
      .put('/v1/me/profile')
      .set('Content-Type', 'application/json');
    if (token !== null) {
      call.set('Authorization', `Bearer ${token}`);
    }
    return call.send(body);
  }

  function get(path: string, token: string | null = 'owner') {
    const call = request(app!.getHttpServer()).get(path);
    return token === null ? call : call.set('Authorization', `Bearer ${token}`);
  }

  it('requires authentication for saving and reading a profile', async () => {
    for (const token of [null, 'invalid']) {
      const write = await save(minimalProfile, token).expect(401);
      expect(write.body.code).toBe('UNAUTHENTICATED');
      await get(`/v1/profiles/${DEMO_IDS.users.an}`, token)
        .expect(401)
        .expect('WWW-Authenticate', token === null ? 'Bearer' : 'Bearer error="invalid_token"');
    }
    expect(await database.userProfile.count({ where: { userId: ownerId } })).toBe(0);
  });

  it('rejects malformed JSON and non-object profile bodies', async () => {
    await save('{"displayName":').expect(400);
    await save('null').expect(400);
    await save([]).expect(422);
    expect(await database.userProfile.count({ where: { userId: ownerId } })).toBe(0);
  });

  it('documents both profile endpoints and their payload and status contracts in Swagger', async () => {
    const response = await get('/api-docs-json').expect(200);
    const saveOperation = response.body.paths['/v1/me/profile'].put;
    const readOperation = response.body.paths['/v1/profiles/{userId}'].get;
    expect(saveOperation.operationId).toBe('saveMyProfile');
    expect(Object.keys(saveOperation.responses).sort()).toEqual([
      '200',
      '201',
      '400',
      '401',
      '422',
      'default',
    ]);
    const schema = saveOperation.requestBody.content['application/json'].schema;
    expect(schema.required.sort()).toEqual(Object.keys(minimalProfile).sort());
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.availability.type).toEqual(['object', 'null']);
    expect(readOperation.operationId).toBe('getProfile');
    expect(readOperation.parameters[0]).toMatchObject({ name: 'userId', required: true });
    expect(
      readOperation.responses['200'].content['application/json'].schema.properties,
    ).not.toHaveProperty('cv');
  });

  it('completes onboarding with a display name and unlocks profile-required endpoints', async () => {
    const before = await get('/v1/me').expect(200);
    expect(before.body).toMatchObject({ userId: ownerId, profile: null, cv: null });
    const blocked = await get('/v1/competitions').expect(403);
    expect(blocked.body.code).toBe('PROFILE_REQUIRED');

    const saved = await save()
      .expect(201)
      .expect('Cache-Control', 'no-store')
      .expect('Content-Type', /application\/json/);
    expect(saved.body).toEqual({
      userId: ownerId,
      avatarUrl: null,
      updatedAt: expect.stringMatching(/Z$/),
      data: minimalProfile,
    });
    expect(saved.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
    const after = await get('/v1/me').expect(200);
    expect(after.body.profile).toEqual(saved.body);
    expect(after.body.canModerateCompetitions).toBe(false);
    await get('/v1/competitions').expect(200);
  });

  it('trims editable strings and preserves skill and evidence order across all reads', async () => {
    const input = fullProfile();
    input.displayName = '  Nguyễn An  ';
    input.school = '  HCMUT  ';
    input.bio = '  Bio  ';
    input.desiredRole = '  UI/UX Designer  ';
    input.goal = '  Goal  ';
    input.skills = ['  User research  ', '  Figma  '];
    input.evidence[0] = {
      kind: 'PROJECT',
      label: '  Project Z  ',
      description: '  First item  ',
      url: '  https://example.org/z  ',
    };
    const saved = await save(input).expect(201);
    expect(saved.body.data).toEqual({
      ...fullProfile(),
      bio: 'Bio',
      goal: 'Goal',
      evidence: [
        { ...fullProfile().evidence[0], description: 'First item' },
        { ...fullProfile().evidence[1], description: null },
      ],
    });
    const me = await get('/v1/me').expect(200);
    const member = await get(`/v1/profiles/${ownerId.toUpperCase()}`, 'reader').expect(200);
    expect(me.body.profile).toEqual(saved.body);
    expect(member.body).toEqual(saved.body);
    const ownProfile = await get(`/v1/profiles/${ownerId}`).expect(200);
    expect(ownProfile.body).toEqual(saved.body);
  });

  it('replaces all editable fields and leaves avatar, identity and CV metadata intact', async () => {
    await save(fullProfile()).expect(201);
    const original = await database.userProfile.update({
      where: { userId: ownerId },
      data: {
        avatarUrl: 'https://example.org/avatar.png',
        cvDocuments: {
          create: { objectKey: `test/${randomUUID()}`, fileName: 'synthetic.pdf', sizeBytes: 100 },
        },
      },
      include: { cvDocuments: true },
    });
    const saved = await save().expect(200);
    expect(saved.body.data).toEqual(minimalProfile);
    expect(saved.body.avatarUrl).toBe(original.avatarUrl);
    const profile = await database.userProfile.findUniqueOrThrow({
      where: { userId: ownerId },
      include: { skills: true, interests: true, evidence: true, cvDocuments: true },
    });
    expect(profile.createdAt).toEqual(original.createdAt);
    expect(profile.skills).toEqual([]);
    expect(profile.interests).toEqual([]);
    expect(profile.evidence).toEqual([]);
    expect(profile.cvDocuments).toEqual(original.cvDocuments);
    const me = await get('/v1/me').expect(200);
    expect(me.body.profile).toEqual(saved.body);
    expect(me.body.cv.id).toBe(original.cvDocuments[0]!.id);
  });

  it('replaces populated collections rather than appending and allows identical evidence items', async () => {
    await save(fullProfile()).expect(201);
    const input = fullProfile();
    input.skills = ['TypeScript'];
    input.interests = ['ENVIRONMENT'];
    const item = { kind: 'PROJECT' as const, label: 'New project', url: 'https://example.org/new' };
    input.evidence = [item, item];
    const saved = await save(input).expect(200);
    expect(saved.body.data).toEqual({
      ...input,
      evidence: input.evidence.map((entry) => ({ ...entry, description: null })),
    });
    const member = await get(`/v1/profiles/${ownerId}`, 'reader').expect(200);
    expect(member.body).toEqual(saved.body);
  });

  it('accepts empty optional strings and equal weekly hour bounds', async () => {
    const input = {
      ...minimalProfile,
      school: '  ',
      bio: '  ',
      goal: '  ',
      availability: { mode: 'HYBRID', minHoursPerWeek: 0, maxHoursPerWeek: 0 },
    };
    const saved = await save(input).expect(201);
    expect(saved.body.data).toEqual({ ...input, school: '', bio: '', goal: '' });
    await save({
      ...minimalProfile,
      availability: { mode: 'IN_PERSON', minHoursPerWeek: 168, maxHoursPerWeek: 168 },
    }).expect(200);
  });

  it('accepts the collection limits without truncation', async () => {
    const input = fullProfile();
    input.skills = Array.from({ length: 12 }, (_, index) => `Skill ${index}`);
    input.interests = [
      'OTHER',
      'ENVIRONMENT',
      'FINANCE',
      'MARKETING',
      'DESIGN',
      'BUSINESS',
      'TECHNOLOGY',
    ];
    input.evidence = Array.from({ length: 8 }, (_, index) => ({
      kind: 'PROJECT',
      label: `Project ${index}`,
      url: `https://example.org/${index}`,
    }));
    const saved = await save(input).expect(201);
    expect(saved.body.data.skills).toEqual(input.skills);
    expect(saved.body.data.evidence).toEqual(
      input.evidence.map((item) => ({ ...item, description: null })),
    );
    expect(saved.body.data.interests).toHaveLength(7);
    expect(saved.body.data.interests).toEqual(expect.arrayContaining(input.interests));
  });

  it('does not expose private CV or internal database fields through member profiles', async () => {
    await save().expect(201);
    await database.cvDocument.create({
      data: {
        userId: ownerId,
        objectKey: `private/${randomUUID()}`,
        fileName: 'private.pdf',
        sizeBytes: 10,
      },
    });
    const member = await get(`/v1/profiles/${ownerId}`, 'reader')
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(Object.keys(member.body).sort()).toEqual(['avatarUrl', 'data', 'updatedAt', 'userId']);
    expect(Object.keys(member.body.data).sort()).toEqual(Object.keys(minimalProfile).sort());
    const serialized = JSON.stringify(member.body);
    for (const field of [
      'objectKey',
      'private.pdf',
      'cvDocuments',
      'createdAt',
      'canModerateCompetitions',
      'email',
    ]) {
      expect(serialized).not.toContain(field);
    }
  });

  it('requires onboarding for member reads and returns the contracted ID errors', async () => {
    const missingProfile = await get(`/v1/profiles/${DEMO_IDS.users.an}`, 'unprofiled').expect(403);
    expect(missingProfile.body.code).toBe('PROFILE_REQUIRED');
    const unknown = await get(`/v1/profiles/${randomUUID()}`, 'reader').expect(404);
    expect(unknown.body.code).toBe('NOT_FOUND');
    const malformed = await get('/v1/profiles/not-a-uuid', 'reader').expect(400);
    expect(malformed.body.code).toBe('INVALID_REQUEST');
  });

  it.each(Object.keys(minimalProfile))(
    'requires the editable field %s, even when nullable',
    async (field) => {
      const input: Record<string, unknown> = { ...minimalProfile };
      delete input[field];
      const response = await save(input).expect(422);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field })]),
      );
      expect(await database.userProfile.count({ where: { userId: ownerId } })).toBe(0);
    },
  );

  it.each([
    ['displayName', null],
    ['displayName', '  '],
    ['displayName', 1],
    ['displayName', 'a'.repeat(81)],
    ['displayName', 'name\0'],
    ['school', 1],
    ['school', 'a'.repeat(121)],
    ['bio', false],
    ['bio', 'a'.repeat(501)],
    ['desiredRole', '  '],
    ['desiredRole', 'a'.repeat(81)],
    ['goal', {}],
    ['goal', 'a'.repeat(301)],
    ['skills', null],
    ['skills', 'Figma'],
    ['skills', ['']],
    ['skills', ['Figma', ' Figma ']],
    ['skills', [1]],
    ['skills', ['a'.repeat(49)]],
    ['skills', ['a\0']],
    ['skills', Array.from({ length: 13 }, (_, index) => `Skill ${index}`)],
    ['interests', null],
    ['interests', 'TECHNOLOGY'],
    ['interests', ['UNKNOWN']],
    ['interests', ['DESIGN', 'DESIGN']],
    ['availability', []],
    ['availability', {}],
    ['availability', { mode: 'REMOTE', minHoursPerWeek: 1, maxHoursPerWeek: 2 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: -1, maxHoursPerWeek: 2 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 169 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: '1', maxHoursPerWeek: 2 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: 1.5, maxHoursPerWeek: 2 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: 3, maxHoursPerWeek: 2 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: 1 }],
    ['availability', { mode: 'ONLINE', minHoursPerWeek: 1, maxHoursPerWeek: 2, extra: true }],
    ['evidence', null],
    ['evidence', {}],
    ['evidence', [null]],
    ['evidence', [[]]],
    ['evidence', Array.from({ length: 9 }, () => fullProfile().evidence[0])],
  ])('rejects invalid %s: %j without changing an existing profile', async (field, value) => {
    const original = await save(fullProfile()).expect(201);
    const response = await save({ ...minimalProfile, [field as string]: value })
      .expect(422)
      .expect('Content-Type', /application\/problem\+json/);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      requestId: response.headers['x-request-id'],
    });
    expect(
      response.body.errors.some((error: { field: string }) =>
        error.field.startsWith(field as string),
      ),
    ).toBe(true);
    const after = await get('/v1/me').expect(200);
    expect(after.body.profile).toEqual(original.body);
  });

  it.each([
    ['kind', 'UNKNOWN'],
    ['kind', null],
    ['label', '  '],
    ['label', 'a'.repeat(101)],
    ['description', 1],
    ['description', 'a'.repeat(501)],
    ['url', 'http://example.org'],
    ['url', 'https://'],
    ['url', 'javascript:alert(1)'],
    ['url', `https://example.org/${'a'.repeat(2048)}`],
    ['extra', true],
  ])('validates nested evidence field %s: %j', async (field, value) => {
    const evidence = { ...fullProfile().evidence[0], [field as string]: value };
    const response = await save({ ...minimalProfile, evidence: [evidence] }).expect(422);
    expect(response.body.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: `evidence.0.${field}` })]),
    );
  });

  it.each(['kind', 'label', 'url'])('requires evidence.%s', async (field) => {
    const evidence: Record<string, unknown> = { ...fullProfile().evidence[0] };
    delete evidence[field];
    await save({ ...minimalProfile, evidence: [evidence] }).expect(422);
  });

  it.each(['userId', 'avatarUrl', 'canModerateCompetitions', 'cv', 'updatedAt'])(
    'rejects non-editable field %s',
    async (field) => {
      await save({ ...minimalProfile, [field]: 'untrusted' }).expect(422);
      expect(await database.userProfile.count({ where: { userId: ownerId } })).toBe(0);
    },
  );

  it('counts Unicode code points rather than UTF-16 code units at all text limits', async () => {
    const input = {
      displayName: '😀'.repeat(80),
      school: '😀'.repeat(120),
      bio: '😀'.repeat(500),
      desiredRole: '😀'.repeat(80),
      goal: '😀'.repeat(300),
      availability: null,
      skills: ['😀'.repeat(48)],
      interests: [],
      evidence: [
        {
          kind: 'ACHIEVEMENT',
          label: '😀'.repeat(100),
          description: '😀'.repeat(500),
          url: 'https://example.org/unicode',
        },
      ],
    };
    const saved = await save(input).expect(201);
    expect(saved.body.data).toEqual(input);
    const fields = ['displayName', 'school', 'bio', 'desiredRole', 'goal'] as const;
    for (const field of fields) {
      await save({ ...input, [field]: `${input[field]}😀` }).expect(422);
    }
    await save({ ...input, skills: [`${input.skills[0]}😀`] }).expect(422);
    await save({
      ...input,
      evidence: [{ ...input.evidence[0], label: `${input.evidence[0]!.label}😀` }],
    }).expect(422);
    await save({
      ...input,
      evidence: [{ ...input.evidence[0], description: `${input.evidence[0]!.description}😀` }],
    }).expect(422);
  });

  it.each(['create', 'update'])(
    'rolls back the entire %s when writing evidence fails',
    async (operation) => {
      if (operation === 'update') {
        await save(fullProfile()).expect(201);
      }
      const query = {
        where: { userId: ownerId },
        include: { skills: true, interests: true, evidence: true },
      };
      const before = await database.userProfile.findUnique(query);
      const client = new pg.Client({ connectionString: isolatedUrl });
      await client.connect();
      try {
        await client.query(`
        CREATE FUNCTION fail_profile_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'Injected evidence write failure';
        END $$;
        CREATE TRIGGER fail_profile_evidence BEFORE INSERT ON profile_evidence
        FOR EACH ROW EXECUTE FUNCTION fail_profile_evidence();
      `);
        await save(fullProfile()).expect(500);
        expect(await database.userProfile.findUnique(query)).toEqual(before);
      } finally {
        await client.query(`
        DROP TRIGGER IF EXISTS fail_profile_evidence ON profile_evidence;
        DROP FUNCTION IF EXISTS fail_profile_evidence();
      `);
        await client.end();
      }
    },
  );

  async function waitForBlockedQueries(pattern: string, count: number) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await admin!.query<{ count: string }>(
        `SELECT count(*) FROM pg_stat_activity
          WHERE datname = $1 AND wait_event_type = 'Lock'
            AND query LIKE $2`,
        [testDatabaseName, pattern],
      );
      if (Number(result.rows[0]!.count) >= count) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Expected ${count} blocked queries matching ${pattern}`);
  }

  it.each(['create', 'update'])(
    'serializes concurrent %s without mixing profile collections',
    async (operation) => {
      if (operation === 'update') {
        await save().expect(201);
      }
      const first = fullProfile();
      const second = {
        ...minimalProfile,
        displayName: 'Second profile',
        skills: ['TypeScript'],
        evidence: [{ kind: 'PORTFOLIO', label: 'Portfolio', url: 'https://example.org/second' }],
      };
      const lock = new pg.Client({ connectionString: isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `profile:${ownerId}`,
      ]);
      const writes = [
        save(first).then((response) => response),
        save(second, 'owner-uppercase').then((response) => response),
      ];
      try {
        await waitForBlockedQueries('SELECT pg_advisory_xact_lock%', 2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      const responses = await Promise.all(writes);
      expect(responses.map((response) => response.status).sort()).toEqual(
        operation === 'create' ? [200, 201] : [200, 200],
      );
      expect(responses[0]!.body.data).toMatchObject(first);
      expect(responses[1]!.body.data).toMatchObject(second);
      const current = await get('/v1/me').expect(200);
      expect(responses.map((response) => response.body)).toContainEqual(current.body.profile);
      expect(await database.userProfile.count({ where: { userId: ownerId } })).toBe(1);
    },
  );

  it.each(['/v1/me', `/v1/profiles/${ownerId}`])(
    'reads a consistent profile snapshot during replacement: %s',
    async (path) => {
      const original = await save(fullProfile()).expect(201);
      const lock = new pg.Client({ connectionString: isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('LOCK TABLE profile_skill IN ACCESS EXCLUSIVE MODE');
      const reading = get(path).then((response) => response);
      try {
        await waitForBlockedQueries('%"profile_skill"%', 1);
        await lock.query('UPDATE user_profile SET display_name = $1 WHERE user_id = $2', [
          'Concurrent profile',
          ownerId,
        ]);
        await lock.query('DELETE FROM profile_skill WHERE user_id = $1', [ownerId]);
        await lock.query(
          'INSERT INTO profile_skill (user_id, skill_name, position) VALUES ($1, $2, 0)',
          [ownerId, 'New skill'],
        );
        await lock.query('COMMIT');
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      const response = await reading;
      expect(response.status).toBe(200);
      const profile = path === '/v1/me' ? response.body.profile : response.body;
      expect(profile).toEqual(original.body);
      const after = await get('/v1/me').expect(200);
      expect(after.body.profile.data).toMatchObject({
        displayName: 'Concurrent profile',
        skills: ['New skill'],
      });
    },
  );
});
