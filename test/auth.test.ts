import 'reflect-metadata';

import { Controller, Get, Module, Req, UseGuards, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedRequest } from '../src/auth/supabase-auth.guard.js';

const projectUrl = 'https://multition-auth-test.supabase.co';
const issuer = `${projectUrl}/auth/v1`;
const memberId = '29c54fce-0e3a-4e95-8d93-a53ede447164';
const adminId = '47931e56-2aa8-484c-8e60-821bb73fb71e';
const keyId = 'local-auth-test';

describe('Supabase JWT guard', () => {
  let app: INestApplication;
  let privateKey: CryptoKey;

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
    const { SupabaseAuthGuard } = await import('../src/auth/supabase-auth.guard.js');

    @Controller('test-session')
    @UseGuards(SupabaseAuthGuard)
    class TestSessionController {
      @Get()
      getSession(@Req() req: AuthenticatedRequest) {
        return req.auth;
      }
    }

    @Module({ imports: [AuthModule], controllers: [TestSessionController] })
    class TestAuthModule {}

    app = await NestFactory.create(TestAuthModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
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

  function getSession(token?: string) {
    const query = request(app.getHttpServer()).get('/test-session');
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
});
