import 'reflect-metadata';

import { randomUUID } from 'node:crypto';

import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Post, Req, UseGuards, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Type } from 'class-transformer';
import { IsString, ValidateNested } from 'class-validator';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedRequest } from '../src/auth/supabase-auth.guard.js';
import type { DatabaseService } from '../src/database.service.js';

const projectUrl = 'https://multition-auth-test.supabase.co';
const issuer = `${projectUrl}/auth/v1`;
const memberId = '29c54fce-0e3a-4e95-8d93-a53ede447164';
const adminId = '47931e56-2aa8-484c-8e60-821bb73fb71e';
const keyId = 'local-auth-test';

describe('Supabase JWT guard', () => {
  let app: INestApplication;
  let runtime: INestApplication | undefined;
  let database: DatabaseService | undefined;
  let privateKey: CryptoKey;
  const profiledUserId = randomUUID();
  const currentCv = {
    id: randomUUID(), fileName: 'Multition_Test_CV.pdf', sizeBytes: 204_800,
    uploadedAt: new Date('2026-11-10T03:00:00Z'),
  };

  beforeAll(async () => {
    vi.stubEnv('SUPABASE_URL', projectUrl);
    vi.stubEnv('ADMIN_USER_IDS', adminId);
    const keys = await generateKeyPair('ES256');
    privateKey = keys.privateKey;
    const publicKey = await exportJWK(keys.publicKey);
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      expect(String(url)).toBe(`${issuer}/.well-known/jwks.json`);
      return Response.json({ keys: [{ ...publicKey, kid: keyId, alg: 'ES256' }] });
    }));

    const { AuthModule } = await import('../src/auth/auth.module.js');
    const { DatabaseModule } = await import('../src/database.module.js');
    const { SupabaseAuthGuard } = await import('../src/auth/supabase-auth.guard.js');
    const { ProfileRequiredGuard } = await import('../src/auth/profile-required.guard.js');
    const { ApiExceptionFilter } = await import('../src/http/api-exception.filter.js');
    const { createApiValidationPipe } = await import('../src/http/api-validation.pipe.js');

    class NestedInput {
      @IsString()
      title!: string;
    }

    class TestInput {
      @Type(() => NestedInput)
      @ValidateNested()
      nested!: NestedInput;
    }

    @Controller('v1/test-session')
    @UseGuards(SupabaseAuthGuard)
    class TestSessionController {
      @Get()
      getSession(@Req() req: AuthenticatedRequest) {
        return req.auth;
      }

      @Get('profile-required')
      @UseGuards(ProfileRequiredGuard)
      protectedRoute() {
        return { ok: true };
      }

      @Get('items/:id')
      readItem(@Param('id', ParseUUIDPipe) id: string) {
        return { id };
      }

      @Post('validated')
      validate(@Body() body: unknown) {
        return createApiValidationPipe().transform(body, { type: 'body', metatype: TestInput });
      }

      @Get('failure')
      failure() {
        throw new Error('Sensitive internal error detail');
      }
    }

    @Module({ imports: [AuthModule, DatabaseModule], controllers: [TestSessionController] })
    class TestAuthModule {}

    app = await NestFactory.create(TestAuthModule, { logger: false, abortOnError: false });
    app.useGlobalFilters(new ApiExceptionFilter(app.getHttpAdapter()));
    await app.listen(0, '127.0.0.1');

    if (process.env.DATABASE_URL) {
      const { createApp } = await import('../src/app.js');
      const { DatabaseService: DatabaseProvider } = await import('../src/database.service.js');
      runtime = await createApp();
      database = runtime.get<DatabaseService>(DatabaseProvider);
      await database.userProfile.create({
        data: {
          userId: profiledUserId,
          displayName: 'Nguyễn Minh An',
          availabilityMode: 'HYBRID',
          minHoursPerWeek: 8,
          maxHoursPerWeek: 12,
          skills: { create: ['React Native', 'TypeScript', 'Figma'].map((skillName, position) => ({ skillName, position })) },
          cvDocuments: { create: [
            {
              objectKey: `test/${profiledUserId}/retired.pdf`, fileName: 'Retired_CV.pdf', sizeBytes: 100_000,
              uploadedAt: new Date('2026-10-21T03:00:00Z'), retiredAt: currentCv.uploadedAt,
            },
            { ...currentCv, objectKey: `test/${profiledUserId}/current.pdf` },
          ] },
        },
      });
      await runtime.listen(0, '127.0.0.1');
    }
  });

  afterAll(async () => {
    try {
      await database?.userProfile.deleteMany({ where: { userId: profiledUserId } });
    } finally {
      await Promise.all([app?.close(), runtime?.close()]);
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  function sign(overrides = {}, key = privateKey) {
    return new SignJWT({
      iss: issuer,
      aud: 'authenticated',
      sub: memberId,
      exp: Math.floor(Date.now() / 1000) + 60,
      role: 'authenticated',
      ...overrides,
    }).setProtectedHeader({ alg: 'ES256', kid: keyId }).sign(key);
  }

  function getSession(token?: string, route = '/v1/test-session') {
    const query = request(app.getHttpServer()).get(route);
    return token ? query.set('Authorization', `Bearer ${token}`) : query;
  }

  it('uses the signed subject and ignores user-supplied admin metadata', async () => {
    const token = await sign({ user_metadata: { role: 'admin', canModerateCompetitions: true } });
    const response = await getSession(token).expect(200).expect('Cache-Control', 'no-store');
    expect(response.body).toEqual({ userId: memberId, canModerateCompetitions: false });
  });

  it('grants moderation only to a configured subject', async () => {
    const response = await getSession(await sign({ sub: adminId })).expect(200);
    expect(response.body).toEqual({ userId: adminId, canModerateCompetitions: true });
  });

  it('returns the MVP problem shape for a missing token', async () => {
    const response = await getSession().expect(401)
      .expect('Content-Type', /application\/problem\+json/)
      .expect('WWW-Authenticate', 'Bearer');
    expect(response.body).toMatchObject({ status: 401, code: 'UNAUTHENTICATED', requestId: expect.any(String) });
  });

  it.each([
    { iss: 'https://another-project.supabase.co/auth/v1' },
    { aud: 'anon' },
    { exp: 1 },
    { sub: 'not-a-uuid' },
    { role: 'service_role' },
    { is_anonymous: true },
  ])('rejects a token with invalid claims %j', async (overrides) => {
    await getSession(await sign(overrides)).expect(401);
  });

  it('rejects a signature made with a different private key', async () => {
    const otherKeys = await generateKeyPair('ES256');
    await getSession(await sign({}, otherKeys.privateKey)).expect(401);
  });

  it('reports an invalid path ID as 400 and an invalid nested field as 422', async () => {
    const token = await sign();
    const pathError = await getSession(token, '/v1/test-session/items/invalid').expect(400);
    expect(pathError.body).toMatchObject({ code: 'INVALID_REQUEST' });

    const inputError = await request(app.getHttpServer()).post('/v1/test-session/validated')
      .set('Authorization', `Bearer ${token}`)
      .send({ nested: { title: 42 } })
      .expect(422);
    expect(inputError.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'nested.title', message: expect.any(String) }],
    });
  });

  it('returns a generic 500 with a request ID for an unexpected exception', async () => {
    const response = await getSession(await sign(), '/v1/test-session/failure').expect(500);
    expect(response.body).toMatchObject({ code: 'INTERNAL_ERROR', requestId: response.headers['x-request-id'] });
    expect(response.text).not.toContain('Sensitive internal error detail');
  });

  describe.runIf(Boolean(process.env.DATABASE_URL))('onboarding', () => {
    it('admits a new signed-in account to /v1/me and gates business endpoints', async () => {
      if (!runtime) throw new Error('The runtime test API was not started');
      const token = await sign({ sub: adminId });
      const response = await request(runtime.getHttpServer()).get('/v1/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect('Cache-Control', 'no-store');
      expect(response.body).toEqual({ userId: adminId, profile: null, cv: null, canModerateCompetitions: true });

      const blocked = await getSession(token, '/v1/test-session/profile-required').expect(403);
      expect(blocked.body).toMatchObject({ code: 'PROFILE_REQUIRED' });
      await getSession(undefined, '/v1/test-session/profile-required').expect(401);
    });

    it('returns the signed-in profile and only the current CV metadata', async () => {
      if (!runtime) throw new Error('The runtime test API was not started');
      const token = await sign({ sub: profiledUserId });
      const response = await request(runtime.getHttpServer()).get('/v1/me')
        .set('Authorization', `Bearer ${token}`).expect(200);
      expect(response.body).toMatchObject({
        userId: profiledUserId,
        canModerateCompetitions: false,
        profile: {
          userId: profiledUserId, updatedAt: expect.stringMatching(/Z$/),
          data: {
            displayName: 'Nguyễn Minh An',
            availability: { mode: 'HYBRID', minHoursPerWeek: 8, maxHoursPerWeek: 12 },
            skills: ['React Native', 'TypeScript', 'Figma'],
          },
        },
      });
      expect(response.body.cv).toEqual({
        ...currentCv,
        uploadedAt: currentCv.uploadedAt.toISOString(),
      });
      await getSession(token, '/v1/test-session/profile-required').expect(200);
    });
  });
});
