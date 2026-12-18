import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiProblem } from '../src/http/api-problem.js';
import { maxCvSizeBytes } from '../src/profiles/cv-file.js';
import { reconcileCvStorage } from '../src/profiles/cv-storage-reconciliation.js';
import { startCvApi, syntheticCv, type CvTestApi } from './helpers/cv-api.js';

const unavailable = () =>
  new ApiProblem({
    status: 503,
    code: 'SERVICE_UNAVAILABLE',
    title: 'Synthetic storage failure',
    detail: 'Try again later.',
  });

describe.runIf(Boolean(process.env.DATABASE_URL))(
  'private CV lifecycle and application access over HTTP',
  () => {
    let api: CvTestApi;
    const objects = new Map<string, Buffer>();
    const put = vi.fn<(key: string, bytes: Uint8Array, contentType: string) => Promise<void>>();
    const remove = vi.fn<(key: string) => Promise<void>>();
    const sign =
      vi.fn<(key: string, lifetime: number) => Promise<{ url: string; expiresAt: string }>>();

    beforeAll(async () => {
      api = await startCvApi();
      vi.spyOn(api.storage, 'upload').mockImplementation(put);
      vi.spyOn(api.storage, 'deleteObject').mockImplementation(remove);
      vi.spyOn(api.storage, 'createDownloadLink').mockImplementation(sign);
    }, 30_000);

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime('2026-12-19T12:00:00Z');
      put.mockReset().mockImplementation(async (key, bytes) => {
        objects.set(key, Buffer.from(bytes));
      });
      remove.mockReset().mockImplementation(async (key) => {
        objects.delete(key);
      });
      sign.mockReset().mockImplementation(async (_key, lifetime) => ({
        url: 'https://example.invalid/private-cv?signature=synthetic',
        expiresAt: new Date(Date.now() + lifetime * 1000).toISOString(),
      }));
      objects.clear();
      await api.reset();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    afterAll(async () => {
      await api?.close();
    });

    function share(cvId: string | null, id: string = api.ids.application, token = 'owner') {
      return api.call('put', `/v1/applications/${id}/cv-sharing`, token).send({ cvId });
    }

    function applicationLink(token = 'captain', id: string = api.ids.application) {
      return api.call('post', `/v1/applications/${id}/cv-download-link`, token);
    }

    function ownerLink(token = 'owner') {
      return api.call('post', '/v1/me/cv/download-link', token);
    }

    function currentCv(userId: string = api.ids.owner) {
      return api.database.cvDocument.findFirstOrThrow({ where: { userId, retiredAt: null } });
    }

    it('requires authentication and onboarding on all five endpoints', async () => {
      for (const token of [null, 'invalid', 'unprofiled']) {
        const status = token === 'unprofiled' ? 403 : 401;
        await api.upload(syntheticCv(), 'cv.pdf', randomUUID(), token).expect(status);
        await api.call('delete', `/v1/me/cv/${randomUUID()}`, token).expect(status);
        await api.call('post', '/v1/me/cv/download-link', token).expect(status);
        await api
          .call('put', `/v1/applications/${api.ids.application}/cv-sharing`, token)
          .send({ cvId: null })
          .expect(status);
        await api
          .call('post', `/v1/applications/${api.ids.application}/cv-download-link`, token)
          .expect(status);
      }
      expect(put).not.toHaveBeenCalled();
    });

    it('uploads a private PDF with owner-only metadata and a random storage key', async () => {
      const bytes = syntheticCv();
      const response = await api
        .upload(bytes, 'CV của An.pdf')
        .expect(201)
        .expect('Cache-Control', 'no-store');
      const cv = await currentCv();
      expect(response.body).toEqual({
        id: cv.id,
        fileName: 'CV của An.pdf',
        sizeBytes: bytes.length,
        uploadedAt: cv.uploadedAt.toISOString(),
      });
      expect(cv.objectKey).toBe(`cv/${api.ids.owner}/${cv.id}.pdf`);
      expect(objects.get(cv.objectKey)).toEqual(bytes);
      expect(put).toHaveBeenCalledWith(cv.objectKey, bytes, 'application/pdf');
      expect(response.text).not.toContain('objectKey');
      const me = await api.call('get', '/v1/me').expect(200);
      expect(me.body.cv).toEqual(response.body);
      const profile = await api
        .call('get', `/v1/profiles/${api.ids.owner}`, 'outsider')
        .expect(200);
      expect(profile.body).not.toHaveProperty('cv');
      expect(profile.text).not.toContain('CV của An.pdf');
    });

    it.each([null, 'invalid'])('rejects a missing or invalid idempotency key: %s', async (key) => {
      const response = await api.upload(syntheticCv(), 'cv.pdf', key).expect(400);
      expect(response.body.code).toBe('INVALID_REQUEST');
      expect(put).not.toHaveBeenCalled();
    });

    it('accepts the exact size limit and rejects a larger file before storage', async () => {
      const pdf = syntheticCv();
      const bytes = Buffer.concat([pdf, Buffer.alloc(maxCvSizeBytes - pdf.length, 0x20)]);
      const response = await api.upload(bytes).expect(201);
      expect(response.body.sizeBytes).toBe(maxCvSizeBytes);
      put.mockClear();
      const tooLarge = await api
        .upload(Buffer.concat([bytes, Buffer.from(' ')]))
        .expect(413)
        .expect('Content-Type', /application\/problem\+json/);
      expect(tooLarge.body.code).toBe('PAYLOAD_TOO_LARGE');
      expect(put).not.toHaveBeenCalled();
      expect((await currentCv()).id).toBe(response.body.id);
    });

    it('rejects empty files, spoofed PDFs and the wrong multipart MIME', async () => {
      await api.upload(Buffer.alloc(0)).expect(422);
      await api.upload(Buffer.from('This is not a PDF')).expect(415);
      await api
        .call('put', '/v1/me/cv')
        .set('Idempotency-Key', randomUUID())
        .attach('file', syntheticCv(), { filename: 'cv.pdf', contentType: 'text/plain' })
        .expect(415);
      expect(put).not.toHaveBeenCalled();
    });

    it('rejects malformed, missing, duplicate and extra multipart fields', async () => {
      await api.call('put', '/v1/me/cv').send({ file: 'not multipart' }).expect(415);
      await api
        .call('put', '/v1/me/cv')
        .set('Content-Type', 'multipart/form-data')
        .send('bad')
        .expect(400);
      await api
        .call('put', '/v1/me/cv')
        .set('Content-Type', 'multipart/form-data; boundary=empty')
        .send('--empty--\r\n')
        .expect(422);
      await api
        .call('put', '/v1/me/cv')
        .attach('other', syntheticCv(), { filename: 'cv.pdf', contentType: 'application/pdf' })
        .expect(400);
      await api
        .upload()
        .attach('file', syntheticCv(), { filename: 'second.pdf', contentType: 'application/pdf' })
        .expect(400);
      await api.upload().field('extra', 'not allowed').expect(400);
      expect(put).not.toHaveBeenCalled();
    });

    it('enforces the PostgreSQL file-name boundary without truncating or requiring a PDF extension', async () => {
      await api.upload(syntheticCv(), 'a'.repeat(255)).expect(201);
      await api.upload(syntheticCv(), 'a'.repeat(256)).expect(422);
      expect(put).toHaveBeenCalledTimes(1);
    });

    it('replays the current upload without calling R2, even if storage is unavailable', async () => {
      const key = randomUUID();
      const first = await api.upload(syntheticCv(), 'cv.pdf', key).expect(201);
      put.mockRejectedValue(unavailable());
      const replay = await api.upload(syntheticCv(), 'cv.pdf', key.toUpperCase()).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(put).toHaveBeenCalledTimes(1);
      expect(await api.database.cvDocument.count({ where: { userId: api.ids.owner } })).toBe(1);
    });

    it.each(['name', 'bytes'])(
      'rejects a reused key with different %s before uploading again',
      async (difference) => {
        const key = randomUUID();
        await api.upload(syntheticCv(), 'cv.pdf', key).expect(201);
        const response = await api
          .upload(
            difference === 'bytes' ? syntheticCv('Changed synthetic CV') : syntheticCv(),
            difference === 'name' ? 'renamed.pdf' : 'cv.pdf',
            key,
          )
          .expect(409);
        expect(response.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
        expect(put).toHaveBeenCalledTimes(1);
      },
    );

    it('scopes the same key to the authenticated owner', async () => {
      const key = randomUUID();
      const first = await api.upload(syntheticCv(), 'cv.pdf', key).expect(201);
      const other = await api.upload(syntheticCv(), 'cv.pdf', key, 'outsider').expect(201);
      expect(other.body.id).not.toBe(first.body.id);
      expect(await currentCv(api.ids.outsider)).toMatchObject({ id: other.body.id });
    });

    it('replaces the current CV atomically and revokes every old share without changing decisions', async () => {
      const first = await api.upload().expect(201);
      const old = await currentCv();
      await share(first.body.id).expect(200);
      await share(first.body.id, api.ids.otherApplication).expect(200);
      const next = await api.upload(syntheticCv('New version')).expect(200);
      expect(next.body.id).not.toBe(first.body.id);
      expect((await currentCv()).id).toBe(next.body.id);
      expect(
        await api.database.cvDocument.findUniqueOrThrow({ where: { id: first.body.id } }),
      ).toMatchObject({ retiredAt: expect.any(Date) });
      expect(objects.has(old.objectKey)).toBe(false);
      for (const [id, captain] of [
        [api.ids.application, 'captain'],
        [api.ids.otherApplication, 'otherCaptain'],
      ] as const) {
        const application = await api.call('get', `/v1/applications/${id}`).expect(200);
        expect(application.body).toMatchObject({
          cvShared: false,
          canDownloadCv: false,
          status: 'PENDING',
        });
        await applicationLink(captain, id).expect(404);
        expect((await api.database.application.findUniqueOrThrow({ where: { id } })).cvId).toBe(
          first.body.id,
        );
      }
      await share(next.body.id).expect(200);
      await applicationLink().expect(200);
      await applicationLink('otherCaptain', api.ids.otherApplication).expect(404);
    });

    it.each(['replace', 'remove'])(
      'rejects upload replay after %s without contacting R2',
      async (action) => {
        const key = randomUUID();
        const first = await api.upload(syntheticCv(), 'cv.pdf', key).expect(201);
        if (action === 'replace') {
          await api.upload(syntheticCv('Replacement')).expect(200);
        } else {
          await api.call('delete', `/v1/me/cv/${first.body.id}`).expect(204);
        }
        put.mockClear();
        const replay = await api.upload(syntheticCv(), 'cv.pdf', key).expect(409);
        expect(replay.body.code).toBe('CV_NOT_CURRENT');
        expect(put).not.toHaveBeenCalled();
      },
    );

    it('keeps old CV and shares on an ambiguous upload failure and compensates the candidate', async () => {
      const first = await api.upload().expect(201);
      const old = await currentCv();
      await share(first.body.id).expect(200);
      const key = randomUUID();
      put.mockImplementationOnce(async (objectKey, bytes) => {
        objects.set(objectKey, Buffer.from(bytes));
        throw unavailable();
      });
      await api.upload(syntheticCv('Upload timeout'), 'cv.pdf', key).expect(503);
      expect((await currentCv()).id).toBe(first.body.id);
      expect([...objects.keys()]).toEqual([old.objectKey]);
      await applicationLink().expect(200);
      expect(
        await api.database.idempotencyRecord.count({ where: { userId: api.ids.owner, key } }),
      ).toBe(0);
      await api.upload(syntheticCv('Upload timeout'), 'cv.pdf', key).expect(200);
    });

    it('rolls back retirement and retry record when metadata insertion fails after upload', async () => {
      const first = await api.upload().expect(201);
      const old = await currentCv();
      await share(first.body.id).expect(200);
      const client = new pg.Client({ connectionString: api.isolatedUrl });
      await client.connect();
      try {
        await client.query(`
        CREATE FUNCTION fail_cv_insert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Injected CV insert failure'; END $$;
        CREATE TRIGGER fail_cv_insert BEFORE INSERT ON cv_document
        FOR EACH ROW EXECUTE FUNCTION fail_cv_insert();
      `);
        await api.upload(syntheticCv('DB failure')).expect(500);
        expect((await currentCv()).id).toBe(first.body.id);
        expect([...objects.keys()]).toEqual([old.objectKey]);
        await applicationLink().expect(200);
        expect(
          await api.database.idempotencyRecord.count({ where: { userId: api.ids.owner } }),
        ).toBe(1);
      } finally {
        await client.query(
          'DROP TRIGGER fail_cv_insert ON cv_document; DROP FUNCTION fail_cv_insert()',
        );
        await client.end();
      }
    });

    it('does not delete a committed candidate when the caller loses its commit acknowledgement', async () => {
      const { IdempotencyService } = await import('../src/idempotency/idempotency.service.js');
      const idempotency = api.app.get(IdempotencyService);
      const execute = idempotency.execute.bind(idempotency);
      const spy = vi.spyOn(idempotency, 'execute').mockImplementationOnce(async (operation) => {
        await execute(operation);
        throw new Error('Synthetic lost commit acknowledgement');
      });
      const key = randomUUID();
      try {
        await api.upload(syntheticCv(), 'cv.pdf', key).expect(500);
        const cv = await currentCv();
        expect(objects.has(cv.objectKey)).toBe(true);
        expect(remove).not.toHaveBeenCalled();
        const replay = await api.upload(syntheticCv(), 'cv.pdf', key).expect(200);
        expect(replay.body.id).toBe(cv.id);
      } finally {
        spy.mockRestore();
      }
    });

    it('defers candidate cleanup when the DB outcome cannot be checked, then permits explicit reconciliation', async () => {
      let restore = () => {};
      put.mockImplementationOnce(async (objectKey, bytes) => {
        objects.set(objectKey, Buffer.from(bytes));
        const failure = vi
          .spyOn(api.database, '$transaction')
          .mockRejectedValueOnce(new Error('Synthetic DB outage during finalization'))
          .mockRejectedValueOnce(new Error('Synthetic DB outage during reconciliation'));
        restore = () => failure.mockRestore();
      });
      try {
        await api.upload().expect(500);
      } finally {
        restore();
      }
      expect(objects.size).toBe(1);
      expect(remove).not.toHaveBeenCalled();
      expect(await api.database.cvDocument.count({ where: { userId: api.ids.owner } })).toBe(0);
      const counts = await reconcileCvStorage(
        api.database,
        {
          listObjects: async () => ({ keys: [...objects.keys()], nextToken: undefined }),
          deleteObject: remove,
        },
        { apply: true, writesPaused: true },
      );
      expect(counts).toMatchObject({ orphaned: 1, deleted: 1, active: 0 });
      expect(objects.size).toBe(0);
    });

    it('keeps successful replacement and revoked permissions when old object deletion fails', async () => {
      const first = await api.upload().expect(201);
      const old = await currentCv();
      await share(first.body.id).expect(200);
      remove.mockRejectedValueOnce(unavailable());
      const next = await api.upload(syntheticCv('Replacement')).expect(200);
      expect((await currentCv()).id).toBe(next.body.id);
      expect(objects.has(old.objectKey)).toBe(true);
      await applicationLink().expect(404);
      await api.call('delete', `/v1/me/cv/${first.body.id}`).expect(204);
      expect(objects.has(old.objectKey)).toBe(false);
      expect((await currentCv()).id).toBe(next.body.id);
    });

    it('retires exactly the requested version, revokes links and makes deletion replay-safe', async () => {
      const first = await api.upload().expect(201);
      await share(first.body.id).expect(200);
      const removed = await api.call('delete', `/v1/me/cv/${first.body.id}`).expect(204);
      expect(removed.text).toBe('');
      await ownerLink().expect(404);
      await applicationLink().expect(404);
      expect(objects.size).toBe(0);
      const retirement = await api.database.cvDocument.findUniqueOrThrow({
        where: { id: first.body.id },
      });
      const second = await api.upload(syntheticCv('New after removal')).expect(201);
      await api.call('delete', `/v1/me/cv/${first.body.id}`).expect(204);
      expect((await currentCv()).id).toBe(second.body.id);
      expect(
        (await api.database.cvDocument.findUniqueOrThrow({ where: { id: first.body.id } }))
          .retiredAt,
      ).toEqual(retirement.retiredAt);
      await api.call('delete', `/v1/me/cv/${second.body.id}`, 'outsider').expect(204);
      await api.call('delete', `/v1/me/cv/${randomUUID()}`).expect(204);
      expect((await currentCv()).id).toBe(second.body.id);
    });

    it('returns 204 despite cleanup failure and retries only the retired object on replay', async () => {
      const first = await api.upload().expect(201);
      const cv = await currentCv();
      remove.mockRejectedValueOnce(unavailable());
      await api.call('delete', `/v1/me/cv/${first.body.id}`).expect(204);
      await ownerLink().expect(404);
      expect(objects.has(cv.objectKey)).toBe(true);
      await api.call('delete', `/v1/me/cv/${first.body.id}`).expect(204);
      expect(objects.has(cv.objectKey)).toBe(false);
    });

    it('issues an owner-only short-lived link and propagates sanitized signing failure', async () => {
      await ownerLink().expect(404);
      await api.upload().expect(201);
      const response = await ownerLink().expect(200).expect('Cache-Control', 'no-store');
      expect(response.body).toEqual({
        url: 'https://example.invalid/private-cv?signature=synthetic',
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      });
      expect(sign).toHaveBeenCalledWith((await currentCv()).objectKey, 120);
      await ownerLink('outsider').expect(404);
      sign.mockRejectedValueOnce(unavailable());
      await ownerLink().expect(503);
    });

    it('grants and revokes consent independently for each pending application', async () => {
      const response = await api.upload().expect(201);
      await applicationLink().expect(404);
      const shared = await share(response.body.id.toUpperCase()).expect(200);
      expect(shared.body).toMatchObject({ cvShared: true, canDownloadCv: true, status: 'PENDING' });
      await share(response.body.id, api.ids.otherApplication).expect(200);
      await applicationLink().expect(200);
      await applicationLink('owner').expect(200);
      await share(null).expect(200);
      await share(null).expect(200);
      await applicationLink().expect(404);
      await applicationLink('owner').expect(404);
      await applicationLink('otherCaptain', api.ids.otherApplication).expect(200);
      expect(
        await api.database.notification.count({ where: { applicationId: api.ids.application } }),
      ).toBe(0);
    });

    it('hides CV links from outsiders and rejects a captain changing the applicant’s consent', async () => {
      const response = await api.upload().expect(201);
      await share(response.body.id).expect(200);
      await share(null, api.ids.application, 'captain').expect(403);
      await share(null, api.ids.application, 'outsider').expect(404);
      await applicationLink('outsider').expect(404);
      await applicationLink('otherCaptain').expect(404);
      await applicationLink('owner', randomUUID()).expect(404);
    });

    it('rejects CVs belonging to another account, missing CVs and retired CVs', async () => {
      const first = await api.upload().expect(201);
      const other = await api
        .upload(syntheticCv(), 'other.pdf', randomUUID(), 'outsider')
        .expect(201);
      await api.upload(syntheticCv('New current')).expect(200);
      for (const id of [first.body.id, other.body.id, randomUUID()]) {
        const response = await share(id).expect(409);
        expect(response.body.code).toBe('CV_NOT_CURRENT');
      }
      expect(
        (await api.database.application.findUniqueOrThrow({ where: { id: api.ids.application } }))
          .cvId,
      ).toBeNull();
    });

    it.each([{}, { cvId: 'invalid' }, { cvId: 1 }, { cvId: null, extra: true }, []])(
      'validates the complete consent payload %j',
      async (body) => {
        const response = await api
          .call('put', `/v1/applications/${api.ids.application}/cv-sharing`)
          .send(body)
          .expect(422);
        expect(response.body.code).toBe('VALIDATION_FAILED');
      },
    );

    it('validates path IDs on delete, consent and application download', async () => {
      await api.call('delete', '/v1/me/cv/invalid').expect(400);
      await api.call('put', '/v1/applications/invalid/cv-sharing').send({ cvId: null }).expect(400);
      await api.call('post', '/v1/applications/invalid/cv-download-link').expect(400);
    });

    it.each(['ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CLOSED'] as const)(
      'denies captain access but retains owner access to the shared current file after %s',
      async (status) => {
        const response = await api.upload().expect(201);
        await share(response.body.id).expect(200);
        await api.database.application.update({
          where: { id: api.ids.application },
          data: {
            status,
            resolvedAt: new Date(),
            closedReason: status === 'CLOSED' ? 'POST_CLOSED' : null,
          },
        });
        await applicationLink().expect(404);
        await applicationLink('owner').expect(200);
        const consent = await share(null).expect(409);
        expect(consent.body.code).toBe('APPLICATION_NOT_PENDING');
        const application = await api
          .call('get', `/v1/applications/${api.ids.application}`, 'captain')
          .expect(200);
        expect(application.body).toMatchObject({ cvShared: true, canDownloadCv: false, status });
      },
    );

    it('uses effective expiry for links and materializes expiry once when consent is changed', async () => {
      const response = await api.upload().expect(201);
      await share(response.body.id).expect(200);
      const closesAt = new Date(Date.now() - 1);
      await api.database.recruitmentPost.update({
        where: { id: api.ids.post },
        data: { closesAt },
      });
      await applicationLink().expect(404);
      await applicationLink('owner').expect(200);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const consent = await share(null).expect(409);
        expect(consent.body.code).toBe('APPLICATION_NOT_PENDING');
      }
      const application = await api.database.application.findUniqueOrThrow({
        where: { id: api.ids.application },
      });
      expect(application).toMatchObject({
        status: 'CLOSED',
        closedReason: 'POST_EXPIRED',
        resolvedAt: closesAt,
      });
      expect(
        await api.database.notification.count({
          where: { applicationId: api.ids.application, type: 'APPLICATION_CLOSED' },
        }),
      ).toBe(1);
    });

    it('checks current captain membership rather than a historical membership', async () => {
      const response = await api.upload().expect(201);
      await share(response.body.id).expect(200);
      await api.database.teamMembership.updateMany({
        where: { teamId: api.ids.team, userId: api.ids.captain },
        data: { endedAt: new Date() },
      });
      await api.database.teamMembership.create({
        data: {
          teamId: api.ids.team,
          competitionId: api.ids.competition,
          userId: api.ids.outsider,
          role: 'CAPTAIN',
        },
      });
      await applicationLink('captain').expect(404);
      await applicationLink('outsider').expect(200);
    });

    it('documents all five CV operations and preserves their status codes', async () => {
      const response = await api.call('get', '/api-docs-json').expect(200);
      const paths = response.body.paths;
      expect(paths['/v1/me/cv'].put.operationId).toBe('putMyCv');
      expect(paths['/v1/me/cv'].put.responses).toHaveProperty('413');
      expect(paths['/v1/me/cv/{cvId}'].delete.responses).toHaveProperty('204');
      expect(paths['/v1/me/cv/download-link'].post.responses).toHaveProperty('200');
      expect(paths['/v1/applications/{applicationId}/cv-sharing'].put.operationId).toBe(
        'setApplicationCvSharing',
      );
      expect(paths['/v1/applications/{applicationId}/cv-download-link'].post.operationId).toBe(
        'createApplicationCvDownloadLink',
      );
    });

    it('allows two same-key uploads outside DB locks but commits at most one CV', async () => {
      const key = randomUUID();
      let release!: () => void;
      let ready!: () => void;
      const bothUploaded = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered = 0;
      put.mockImplementation(async (objectKey, bytes) => {
        objects.set(objectKey, Buffer.from(bytes));
        entered += 1;
        if (entered === 2) ready();
        await gate;
      });
      const writes = [
        api.upload(syntheticCv(), 'cv.pdf', key).then((response) => response),
        api.upload(syntheticCv(), 'cv.pdf', key).then((response) => response),
      ];
      try {
        await bothUploaded;
        // No DB/business lock is held across storage I/O.
        const lock = new pg.Client({ connectionString: api.isolatedUrl });
        await lock.connect();
        try {
          await lock.query('BEGIN');
          const result = await lock.query<{ user_id: string }>(
            'SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE NOWAIT',
            [api.ids.owner],
          );
          expect(result.rows).toHaveLength(1);
        } finally {
          await lock.query('ROLLBACK');
          await lock.end();
        }
      } finally {
        release();
      }
      const responses = await Promise.all(writes);
      expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
      const other = responses.find((response) => response.status !== 201)!;
      expect([200, 409]).toContain(other.status);
      if (other.status === 409) expect(other.body.code).toBe('REQUEST_IN_PROGRESS');
      const replay = await api.upload(syntheticCv(), 'cv.pdf', key).expect(200);
      expect(replay.body.id).toBe((await currentCv()).id);
      expect(objects.size).toBe(1);
      expect(await api.database.cvDocument.count({ where: { userId: api.ids.owner } })).toBe(1);
    });

    it('serializes different-key replacements and removes only the losing version', async () => {
      await api.upload().expect(201);
      const lock = new pg.Client({ connectionString: api.isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE', [
        api.ids.owner,
      ]);
      const writes = [
        api.upload(syntheticCv('First replacement')).then((response) => response),
        api.upload(syntheticCv('Second replacement')).then((response) => response),
      ];
      try {
        await api.waitForBlockedQueries('SELECT user_id FROM user_profile%', 2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      const responses = await Promise.all(writes);
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      expect(responses.map((response) => response.body.id)).toContain((await currentCv()).id);
      expect(objects.size).toBe(1);
      expect(
        await api.database.cvDocument.count({ where: { userId: api.ids.owner, retiredAt: null } }),
      ).toBe(1);
    });

    it('rechecks payload identity after uploading when another payload wins the same key', async () => {
      const key = randomUUID();
      let entered!: () => void;
      let release!: () => void;
      const uploading = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      put.mockImplementationOnce(async (objectKey, bytes) => {
        objects.set(objectKey, Buffer.from(bytes));
        entered();
        await gate;
      });
      const losing = api
        .upload(syntheticCv('Slow upload'), 'cv.pdf', key)
        .then((response) => response);
      let winnerId: string | undefined;
      try {
        await uploading;
        const winner = await api.upload(syntheticCv('Winning payload'), 'cv.pdf', key).expect(201);
        winnerId = winner.body.id;
      } finally {
        release();
      }
      const response = await losing;
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect((await currentCv()).id).toBe(winnerId);
      expect(objects.size).toBe(1);
    });

    it('preserves a concurrent replacement when deletion targets the old CV ID', async () => {
      const old = await api.upload().expect(201);
      await share(old.body.id).expect(200);
      const lock = new pg.Client({ connectionString: api.isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE', [
        api.ids.owner,
      ]);
      const replacement = api
        .upload(syntheticCv('Replacement during delete'))
        .then((response) => response);
      const deletion = api.call('delete', `/v1/me/cv/${old.body.id}`).then((response) => response);
      try {
        await api.waitForBlockedQueries('SELECT user_id FROM user_profile%', 2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      const next = await replacement;
      expect([200, 201]).toContain(next.status);
      expect((await deletion).status).toBe(204);
      expect((await currentCv()).id).toBe(next.body.id);
      expect(objects.size).toBe(1);
      await applicationLink().expect(404);
    });

    it('coordinates submission with replacement without sharing the replacement implicitly', async () => {
      const old = await api.upload().expect(201);
      await api.database.application.delete({ where: { id: api.ids.application } });
      const lock = new pg.Client({ connectionString: api.isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE', [
        api.ids.owner,
      ]);
      const submission = api
        .call('post', `/v1/recruitment-posts/${api.ids.post}/applications`)
        .set('Idempotency-Key', randomUUID())
        .send({ cvId: old.body.id })
        .then((response) => response);
      const replacement = api
        .upload(syntheticCv('New after submission'))
        .then((response) => response);
      try {
        await api.waitForBlockedQueries('SELECT user_id FROM user_profile%', 2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      expect((await replacement).status).toBe(200);
      const response = await submission;
      expect([201, 409]).toContain(response.status);
      if (response.status === 201) {
        const application = await api
          .call('get', `/v1/applications/${response.body.id}`)
          .expect(200);
        expect(application.body.cvShared).toBe(false);
      } else {
        expect(response.body.code).toBe('CV_NOT_CURRENT');
      }
      expect(
        (await api.database.recruitmentPost.findUniqueOrThrow({ where: { id: api.ids.post } }))
          .slotsFilled,
      ).toBe(0);
    });

    it('does not restore old sharing when replacement races with consent', async () => {
      const first = await api.upload().expect(201);
      const lock = new pg.Client({ connectionString: api.isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT user_id FROM user_profile WHERE user_id = $1 FOR NO KEY UPDATE', [
        api.ids.owner,
      ]);
      const replacement = api
        .upload(syntheticCv('Concurrent replacement'))
        .then((response) => response);
      const consent = share(first.body.id).then((response) => response);
      try {
        await api.waitForBlockedQueries('SELECT user_id FROM user_profile%', 2);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      expect((await replacement).status).toBe(200);
      const consentResponse = await consent;
      expect([200, 409]).toContain(consentResponse.status);
      if (consentResponse.status === 409) expect(consentResponse.body.code).toBe('CV_NOT_CURRENT');
      await applicationLink().expect(404);
      const application = await api
        .call('get', `/v1/applications/${api.ids.application}`)
        .expect(200);
      expect(application.body.cvShared).toBe(false);
    });

    it.each(['ACCEPT', 'REJECT', 'WITHDRAW'] as const)(
      'coordinates consent with %s without changing the final decision or duplicating effects',
      async (action) => {
        const uploaded = await api.upload().expect(201);
        const lock = new pg.Client({ connectionString: api.isolatedUrl });
        await lock.connect();
        await lock.query('BEGIN');
        await lock.query('SELECT team_id FROM team WHERE team_id = $1 FOR UPDATE', [api.ids.team]);
        const consent = share(uploaded.body.id).then((response) => response);
        const path = `/v1/applications/${api.ids.application}`;
        const decision =
          action === 'WITHDRAW'
            ? api.call('post', `${path}/withdraw`).then((response) => response)
            : api
                .call('post', `${path}/decision`, 'captain')
                .send({ decision: action })
                .then((response) => response);
        try {
          await api.waitForBlockedQueries('%team_id%FOR UPDATE%', 2);
        } finally {
          await lock.query('ROLLBACK');
          await lock.end();
        }
        expect((await decision).status).toBe(200);
        expect([200, 409]).toContain((await consent).status);
        const expected = { ACCEPT: 'ACCEPTED', REJECT: 'REJECTED', WITHDRAW: 'WITHDRAWN' }[action];
        const application = await api.database.application.findUniqueOrThrow({
          where: { id: api.ids.application },
        });
        expect(application.status).toBe(expected);
        await applicationLink().expect(404);
        const notificationTypes = {
          ACCEPT: 'APPLICATION_ACCEPTED',
          REJECT: 'APPLICATION_REJECTED',
          WITHDRAW: 'APPLICATION_WITHDRAWN',
        } as const;
        expect(
          await api.database.notification.count({
            where: { applicationId: api.ids.application, type: notificationTypes[action] },
          }),
        ).toBe(1);
      },
    );

    it('rechecks expiry after a download waits for a post lock', async () => {
      const first = await api.upload().expect(201);
      await share(first.body.id).expect(200);
      const deadline = new Date(Date.now() + 1000);
      await api.database.recruitmentPost.update({
        where: { id: api.ids.post },
        data: { closesAt: deadline },
      });
      const lock = new pg.Client({ connectionString: api.isolatedUrl });
      await lock.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT post_id FROM recruitment_post WHERE post_id = $1 FOR UPDATE', [
        api.ids.post,
      ]);
      const download = applicationLink().then((response) => response);
      try {
        await api.waitForBlockedQueries('SELECT post_id FROM recruitment_post%');
        vi.setSystemTime(deadline);
      } finally {
        await lock.query('ROLLBACK');
        await lock.end();
      }
      expect((await download).status).toBe(404);
      expect(sign).not.toHaveBeenCalled();
    });

    it('serializes link issuance with revocation, then denies every new link', async () => {
      const first = await api.upload().expect(201);
      await share(first.body.id).expect(200);
      let entered!: () => void;
      let release!: () => void;
      const signing = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      sign.mockImplementationOnce(async () => {
        entered();
        await gate;
        return {
          url: 'https://example.invalid/already-issued',
          expiresAt: new Date(Date.now() + 120_000).toISOString(),
        };
      });
      const download = applicationLink().then((response) => response);
      let revoke: ReturnType<typeof share> | undefined;
      try {
        await signing;
        revoke = share(null);
        const running = revoke.then((response) => response);
        await api.waitForBlockedQueries('SELECT team_id FROM team%');
        release();
        expect((await download).status).toBe(200);
        expect((await running).status).toBe(200);
      } finally {
        release();
      }
      await applicationLink().expect(404);
    });

    it('finishes an already-authorized link before retirement and denies links after removal', async () => {
      const cv = await api.upload().expect(201);
      await share(cv.body.id).expect(200);
      let entered!: () => void;
      let release!: () => void;
      const signing = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      sign.mockImplementationOnce(async () => {
        entered();
        await gate;
        return {
          url: 'https://example.invalid/issued-before-retirement',
          expiresAt: new Date(Date.now() + 120_000).toISOString(),
        };
      });
      const link = applicationLink().then((response) => response);
      await signing;
      const deletion = api.call('delete', `/v1/me/cv/${cv.body.id}`).then((response) => response);
      try {
        await api.waitForBlockedQueries('SELECT user_id FROM user_profile%');
      } finally {
        release();
      }
      expect((await link).status).toBe(200);
      expect((await deletion).status).toBe(204);
      await applicationLink().expect(404);
      await ownerLink().expect(404);
    });

    it('reconciles only managed orphaned/retired objects, paginates and defaults to dry-run', async () => {
      const first = await api.upload().expect(201);
      const old = await currentCv();
      remove.mockRejectedValueOnce(unavailable());
      await api.upload(syntheticCv('Current')).expect(200);
      const current = await currentCv();
      const orphan = `cv/${api.ids.owner}/${randomUUID()}.pdf`;
      const unmanaged = 'cv/do-not-touch/foreign.pdf';
      objects.set(orphan, syntheticCv());
      const list = vi
        .fn()
        .mockResolvedValueOnce({ keys: [old.objectKey, current.objectKey], nextToken: 'page-2' })
        .mockResolvedValueOnce({ keys: [orphan, unmanaged], nextToken: undefined });
      const storage = { listObjects: list, deleteObject: remove };
      const dryRun = await reconcileCvStorage(api.database, storage, {
        apply: false,
        writesPaused: false,
      });
      expect(dryRun).toEqual({
        examined: 4,
        active: 1,
        retired: 1,
        orphaned: 1,
        unmanaged: 1,
        deleted: 0,
        failed: 0,
      });
      expect(list.mock.calls[1]).toEqual(['cv/', 'page-2']);
      expect(objects.has(old.objectKey)).toBe(true);
      expect(first.body.id).toBe(old.id);
      await expect(
        reconcileCvStorage(api.database, storage, { apply: true, writesPaused: false }),
      ).rejects.toThrow('Pause');
      list.mockResolvedValueOnce({
        keys: [old.objectKey, current.objectKey, orphan, unmanaged],
        nextToken: undefined,
      });
      const applied = await reconcileCvStorage(api.database, storage, {
        apply: true,
        writesPaused: true,
      });
      expect(applied.deleted).toBe(2);
      expect([...objects.keys()]).toEqual([current.objectKey]);
      expect(await api.database.cvDocument.findUnique({ where: { id: old.id } })).not.toBeNull();
      expect(remove).not.toHaveBeenCalledWith(unmanaged);
    });

    it('reports cleanup failures and stops rather than deleting after an unverified DB read', async () => {
      const orphan = `cv/${api.ids.owner}/${randomUUID()}.pdf`;
      const storage = {
        listObjects: async () => ({ keys: [orphan], nextToken: undefined }),
        deleteObject: remove,
      };
      remove.mockRejectedValueOnce(unavailable());
      const counts = await reconcileCvStorage(api.database, storage, {
        apply: true,
        writesPaused: true,
      });
      expect(counts).toMatchObject({ orphaned: 1, deleted: 0, failed: 1 });
      remove.mockClear();
      const failure = vi
        .spyOn(api.database.cvDocument, 'findUnique')
        .mockRejectedValueOnce(new Error('DB unavailable'));
      try {
        await expect(
          reconcileCvStorage(api.database, storage, { apply: true, writesPaused: true }),
        ).rejects.toThrow('DB unavailable');
        expect(remove).not.toHaveBeenCalled();
      } finally {
        failure.mockRestore();
      }
    });
  },
);
