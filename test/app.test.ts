import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEMO_IDS } from '../prisma/demo-data.js';
import { createApp } from '../src/app.js';

describe('Multition API', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reports service health', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);
    expect(response.body).toMatchObject({ status: 'ok', service: 'multition-api' });
    expect(response.headers['x-multition-revision']).toBe(process.env.APP_REVISION ?? 'development');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const response = await request(app.getHttpServer()).get('/not-implemented').expect(404);
    expect(response.body).toEqual({ error: 'NOT_FOUND', message: 'Route not found.' });
  });

  it('normalizes a missing /v1 route with the same request ID as the response header', async () => {
    const response = await request(app.getHttpServer()).get('/v1/not-implemented').expect(404)
      .expect('Content-Type', /application\/problem\+json/)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toEqual({
      type: 'urn:multition:problem:not-found',
      title: 'Not found',
      status: 404,
      code: 'NOT_FOUND',
      detail: 'The requested resource is unavailable.',
      requestId: response.headers['x-request-id'],
    });
  });

  it('returns 400 Problem Details for malformed JSON', async () => {
    const response = await request(app.getHttpServer()).post('/v1/me/profile')
      .set('Content-Type', 'application/json')
      .send('{"profile":')
      .expect(400)
      .expect('Content-Type', /application\/problem\+json/);
    expect(response.body).toMatchObject({ code: 'INVALID_REQUEST', requestId: response.headers['x-request-id'] });
  });

  it('requires a token on the live /v1/me endpoint', async () => {
    const response = await request(app.getHttpServer()).get('/v1/me')
      .expect(401)
      .expect('WWW-Authenticate', 'Bearer')
      .expect('Cache-Control', 'no-store');
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED', requestId: response.headers['x-request-id'] });
  });

  it('attaches the shared headers to a v1 CORS preflight', async () => {
    const allowedOrigin = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',')[0]!.trim();
    await request(app.getHttpServer()).options('/v1/me')
      .set('Origin', allowedOrigin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization')
      .expect(204)
      .expect('Cache-Control', 'no-store')
      .expect('X-Request-ID', /^[a-f0-9-]{36}$/);
  });

  it('serves OpenAPI for the running service', async () => {
    const response = await request(app.getHttpServer()).get('/api-docs-json').expect(200);
    expect(response.body.paths).toMatchObject({
      '/health': { get: { operationId: 'getHealth' } },
      '/ready': { get: { operationId: 'getReadiness' } },
      '/v1/me': { get: {
        operationId: 'getMe',
        security: [{ SupabaseBearer: [] }],
        responses: { 401: { content: { 'application/problem+json': { schema: { type: 'object' } } } } },
      } },
    });
  });

  it('pre-fills messaging request bodies with seed-backed examples', async () => {
    const response = await request(app.getHttpServer()).get('/api-docs-json').expect(200);
    const example = (path: string) => response.body.paths[path].post.requestBody.content['application/json'].schema.example;
    expect(example('/v1/chat-requests')).toEqual({
      recipientId: DEMO_IDS.users.khanh,
      text: expect.any(String),
      recruitmentPostId: DEMO_IDS.posts.laXanhDesignOpen,
    });
    expect(example('/v1/chat-requests/{requestId}/decision')).toEqual({ decision: 'ACCEPT' });
    expect(example('/v1/conversations/{conversationId}/messages')).toEqual({ text: expect.any(String) });
  });

  it('documents messaging payloads, retry keys and problem responses', async () => {
    const response = await request(app.getHttpServer()).get('/api-docs-json').expect(200);
    const problem = { content: { 'application/problem+json': { schema: { type: 'object' } } } };
    const json = (...required: string[]) => ({
      content: { 'application/json': { schema: { type: 'object', required: expect.arrayContaining(required) } } },
    });
    const page = json('items', 'nextCursor');
    const chatRequest = json('sender', 'recipient', 'status', 'conversationId');
    const conversation = json('kind', 'team', 'peer', 'lastMessage', 'updatedAt');
    const message = json('id', 'conversationId', 'sender', 'text', 'createdAt');
    const idempotencyKey = expect.arrayContaining([
      expect.objectContaining({ name: 'Idempotency-Key', in: 'header', required: true }),
    ]);
    expect(response.body.paths).toMatchObject({
      '/v1/chat-requests': {
        get: {
          operationId: 'listChatRequests', tags: ['Messaging'], security: [{ SupabaseBearer: [] }],
          responses: { 200: page },
        },
        post: {
          operationId: 'sendChatRequest', parameters: idempotencyKey,
          responses: {
            201: { ...chatRequest, headers: { Location: { schema: { type: 'string' } } } },
            200: chatRequest,
            409: problem,
          },
        },
      },
      '/v1/chat-requests/{requestId}': { get: { operationId: 'getChatRequest', responses: { 200: chatRequest, 404: problem } } },
      '/v1/chat-requests/{requestId}/decision': {
        post: { operationId: 'decideChatRequest', responses: { 200: chatRequest, 403: problem, 409: problem } },
      },
      '/v1/conversations': { get: { operationId: 'listConversations', responses: { 200: page } } },
      '/v1/conversations/{conversationId}': { get: { operationId: 'getConversation', responses: { 200: conversation, 404: problem } } },
      '/v1/conversations/{conversationId}/messages': {
        get: { operationId: 'listMessages', responses: { 200: page } },
        post: {
          operationId: 'sendMessage',
          parameters: expect.arrayContaining([
            expect.objectContaining({ name: 'Idempotency-Key', in: 'header', required: true }),
            expect.objectContaining({ name: 'conversationId', in: 'path', required: true }),
          ]),
          responses: { 201: message, 200: message, 409: problem },
        },
      },
    });
  });

  it('documents the team list, roster and managed post responses', async () => {
    const response = await request(app.getHttpServer()).get('/api-docs-json').expect(200);
    const page = { content: { 'application/json': { schema: { required: ['items', 'nextCursor'] } } } };
    expect(response.body.paths).toMatchObject({
      '/v1/me/teams': { get: { operationId: 'listMyTeams', responses: { 200: page } } },
      '/v1/teams/{teamId}': { get: {
        operationId: 'getTeam',
        responses: { 200: { content: { 'application/json': { schema: {
          allOf: expect.arrayContaining([expect.objectContaining({
            required: ['members', 'openReservedSeats', 'availableToPublish'],
          })]),
        } } } } },
      } },
      '/v1/teams/{teamId}/recruitment-posts': { get: {
        operationId: 'listManagedRecruitmentPosts',
        parameters: expect.arrayContaining([expect.objectContaining({ name: 'status', in: 'query' })]),
        responses: { 200: page },
      } },
    });
  });

  it.runIf(Boolean(process.env.DATABASE_URL))('reports database readiness', async () => {
    const response = await request(app.getHttpServer()).get('/ready').expect(200);
    expect(response.body).toMatchObject({ status: 'ok', service: 'multition-api' });
  });
});
