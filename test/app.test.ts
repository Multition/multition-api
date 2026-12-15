import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

  it('serves OpenAPI for the running service', async () => {
    const response = await request(app.getHttpServer()).get('/api-docs-json').expect(200);
    expect(response.body.paths).toMatchObject({
      '/health': { get: { operationId: 'getHealth' } },
      '/ready': { get: { operationId: 'getReadiness' } },
    });
  });

  it.runIf(Boolean(process.env.DATABASE_URL))('reports database readiness', async () => {
    const response = await request(app.getHttpServer()).get('/ready').expect(200);
    expect(response.body).toMatchObject({ status: 'ok', service: 'multition-api' });
  });
});
