import 'reflect-metadata';
import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { vi } from 'vitest';

import type { DatabaseService } from '../../src/database.service.js';

type CvFixtureIds = Record<
  | 'owner'
  | 'captain'
  | 'otherCaptain'
  | 'outsider'
  | 'unprofiled'
  | 'competition'
  | 'team'
  | 'otherTeam'
  | 'post'
  | 'otherPost'
  | 'application'
  | 'otherApplication',
  string
>;

/** An actual, synthetic one-page PDF, with byte offsets computed for its xref table. */
export function syntheticCv(note = 'Synthetic CV for private storage tests') {
  const stream = `BT /F1 12 Tf 40 100 Td (${note.replace(/[()\\]/g, '\\$&')}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

async function createIsolatedDatabase() {
  const configuredUrl = new URL(process.env.DATABASE_URL!);
  const databaseName = `multition_cv_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: configuredUrl.href });
  await admin.connect();
  const isolatedUrl = new URL(configuredUrl);
  isolatedUrl.pathname = `/${databaseName}`;
  let created = false;
  async function closeDatabase() {
    try {
      if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
    } finally {
      await admin.end();
    }
  }
  try {
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    created = true;
    const migrationClient = new pg.Client({ connectionString: isolatedUrl.href });
    await migrationClient.connect();
    try {
      const migrations = new URL('../../prisma/migrations/', import.meta.url);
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
    return { admin, databaseName, url: isolatedUrl.href, closeDatabase };
  } catch (error) {
    await closeDatabase();
    throw error;
  }
}

async function resetCvFixtures(database: DatabaseService, ids: CvFixtureIds) {
  const profileIds = [ids.owner, ids.captain, ids.otherCaptain, ids.outsider];
  await database.team.deleteMany({ where: { id: { in: [ids.team, ids.otherTeam] } } });
  await database.cvDocument.deleteMany({ where: { userId: { in: profileIds } } });
  await database.idempotencyRecord.deleteMany({ where: { userId: { in: profileIds } } });
  await database.competition.upsert({
    where: { id: ids.competition },
    create: {
      id: ids.competition,
      title: 'Synthetic CV competition',
      organizerName: 'Test',
      category: 'TECHNOLOGY',
      officialUrl: `https://example.org/${ids.competition}`,
      normalizedOfficialUrl: `https://example.org/${ids.competition}`,
      verificationStatus: 'VERIFIED',
    },
    update: { verificationStatus: 'VERIFIED', reviewReason: null },
  });
  for (const [teamId, captainId, postId, applicationId] of [
    [ids.team, ids.captain, ids.post, ids.application],
    [ids.otherTeam, ids.otherCaptain, ids.otherPost, ids.otherApplication],
  ] as const) {
    await database.team.create({
      data: {
        id: teamId,
        competitionId: ids.competition,
        name: 'CV fixture team',
        targetTeamSize: 3,
        memberships: { create: { userId: captainId, role: 'CAPTAIN' } },
        posts: {
          create: {
            id: postId,
            role: 'Developer',
            slotsTotal: 1,
            description: 'Synthetic recruitment',
            commitmentMode: 'ONLINE',
            minHoursPerWeek: 1,
            maxHoursPerWeek: 2,
            closesAt: new Date(Date.now() + 86_400_000),
            applications: {
              create: {
                id: applicationId,
                applicantId: ids.owner,
                createdAt: new Date(Date.now() - 60_000),
              },
            },
          },
        },
      },
    });
  }
}

export async function startCvApi() {
  const isolated = await createIsolatedDatabase();
  let app: INestApplication | undefined;
  async function close() {
    try {
      await app?.close();
    } finally {
      try {
        await isolated.closeDatabase();
      } finally {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
      }
    }
  }
  vi.stubEnv('DATABASE_URL', isolated.url);
  vi.stubEnv('LOG_LEVEL', 'silent');
  try {
    const { createApp } = await import('../../src/app.js');
    const { DatabaseService } = await import('../../src/database.service.js');
    const { SupabaseTokenVerifier } = await import('../../src/auth/supabase-token-verifier.js');
    const { R2StorageService } = await import('../../src/storage/r2-storage.service.js');
    const { seedDemoData } = await import('../../prisma/demo-seed.js');
    app = await createApp();
    const running = app;
    const database = app.get(DatabaseService);
    const storage = app.get(R2StorageService);
    const ids: CvFixtureIds = {
      owner: randomUUID(),
      captain: randomUUID(),
      otherCaptain: randomUUID(),
      outsider: randomUUID(),
      unprofiled: randomUUID(),
      competition: randomUUID(),
      team: randomUUID(),
      otherTeam: randomUUID(),
      post: randomUUID(),
      otherPost: randomUUID(),
      application: randomUUID(),
      otherApplication: randomUUID(),
    };
    const profileIds = [ids.owner, ids.captain, ids.otherCaptain, ids.outsider];
    const subjects: Record<string, string> = {
      owner: ids.owner,
      captain: ids.captain,
      otherCaptain: ids.otherCaptain,
      outsider: ids.outsider,
      unprofiled: ids.unprofiled,
    };
    vi.spyOn(app.get(SupabaseTokenVerifier), 'verify').mockImplementation(async (token) => {
      const userId = subjects[token];
      return userId ? { userId, canModerateCompetitions: false } : null;
    });
    await seedDemoData(database);
    await database.userProfile.createMany({
      data: profileIds.map((userId) => ({ userId, displayName: 'Synthetic CV fixture' })),
    });
    await app.listen(0, '127.0.0.1');

    function call(
      method: 'get' | 'put' | 'post' | 'delete',
      path: string,
      token: string | null = 'owner',
    ) {
      const query = request(running.getHttpServer())[method](path);
      return token === null ? query : query.set('Authorization', `Bearer ${token}`);
    }

    function upload(
      bytes = syntheticCv(),
      fileName = 'synthetic.pdf',
      key: string | null = randomUUID(),
      token: string | null = 'owner',
    ) {
      const query = call('put', '/v1/me/cv', token);
      if (key !== null) {
        query.set('Idempotency-Key', key);
      }
      return query.attach('file', bytes, { filename: fileName, contentType: 'application/pdf' });
    }

    async function waitForBlockedQueries(pattern: string, count = 1) {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const result = await isolated.admin.query<{ count: string }>(
          `SELECT count(*) FROM pg_stat_activity
         WHERE datname = $1 AND wait_event_type = 'Lock' AND query LIKE $2`,
          [isolated.databaseName, pattern],
        );
        if (Number(result.rows[0]!.count) >= count) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Expected ${count} blocked CV queries matching ${pattern}`);
    }

    return {
      app: running,
      database,
      storage,
      ids,
      isolatedUrl: isolated.url,
      reset: () => resetCvFixtures(database, ids),
      call,
      upload,
      waitForBlockedQueries,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export type CvTestApi = Awaited<ReturnType<typeof startCvApi>>;
