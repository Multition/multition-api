import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startCvApi, syntheticCv, type CvTestApi } from './helpers/cv-api.js';

async function cleanupSyntheticObjects(api: CvTestApi) {
  const prefix = `cv/${api.ids.owner}/`;
  let token: string | undefined;
  do {
    const page = await api.storage.listObjects(prefix, token);
    token = page.nextToken;
    for (const key of page.keys) {
      if (!key.startsWith(prefix)) {
        throw new Error('Unexpected object outside the synthetic owner namespace');
      }
      await api.storage.deleteObject(key);
    }
  } while (token);
}

// Explicit opt-in: ordinary npm test must never write to configured private storage.
describe.runIf(process.env.RUN_R2_CV_TEST === 'true' && Boolean(process.env.DATABASE_URL))(
  'synthetic private CV workflow on real R2',
  () => {
    let api: CvTestApi | undefined;

    beforeAll(async () => {
      api = await startCvApi();
      await api.reset();
    }, 30_000);

    afterAll(async () => {
      if (!api) return;
      let failed = false;
      try {
        await cleanupSyntheticObjects(api);
      } catch {
        failed = true;
      } finally {
        await api.close();
      }
      if (failed) throw new Error('Synthetic R2 cleanup incomplete; reconcile the test namespace');
    }, 30_000);

    async function download(url: string) {
      try {
        return await fetch(url, { signal: AbortSignal.timeout(15_000) });
      } catch {
        // Network errors may embed the sensitive signed URL.
        throw new Error('Synthetic private file download failed');
      }
    }

    it('uploads, downloads, revokes, replaces, expires and removes only synthetic PDFs', async () => {
      const runtime = api!;
      const firstBytes = syntheticCv();
      const first = await runtime.upload(firstBytes).expect(201);
      const ownerLink = await runtime.call('post', '/v1/me/cv/download-link').expect(200);
      const signed = new URL(ownerLink.body.url);
      expect(signed.protocol).toBe('https:');
      expect(signed.searchParams.get('X-Amz-Expires')).toBe('120');
      expect(Date.parse(ownerLink.body.expiresAt) - Date.now()).toBeLessThanOrEqual(120_000);
      const file = await download(ownerLink.body.url);
      expect(file.status).toBe(200);
      expect(file.headers.get('content-type')).toContain('application/pdf');
      expect(file.headers.get('cache-control')).toContain('no-store');
      expect(Buffer.from(await file.arrayBuffer())).toEqual(firstBytes);

      signed.search = '';
      const unsigned = await download(signed.href);
      // R2's S3 endpoint can reject an unsigned request with 400, not only 403.
      const unsignedError = await unsigned.text();
      const unsignedCode = unsignedError.match(/<Code>([^<]+)<\/Code>/)?.[1];
      const unsignedMessage = unsignedError.match(/<Message>([^<]+)<\/Message>/)?.[1] ?? '';
      expect([400, 401, 403]).toContain(unsigned.status);
      expect(unsignedCode).toMatch(/AccessDenied|InvalidArgument|InvalidRequest|Unauthorized/);
      expect(/auth|sign|credential|x-amz/i.test(unsignedMessage)).toBe(true);

      for (const id of [runtime.ids.application, runtime.ids.otherApplication]) {
        await runtime
          .call('put', `/v1/applications/${id}/cv-sharing`)
          .send({ cvId: first.body.id })
          .expect(200);
      }
      const linkPath = `/v1/applications/${runtime.ids.application}/cv-download-link`;
      const captainLink = await runtime.call('post', linkPath, 'captain').expect(200);
      const captainFile = await download(captainLink.body.url);
      expect(captainFile.status).toBe(200);
      await captainFile.arrayBuffer();
      await runtime.call('post', linkPath, 'outsider').expect(404);
      await runtime
        .call('put', `/v1/applications/${runtime.ids.application}/cv-sharing`)
        .send({ cvId: null })
        .expect(200);
      await runtime.call('post', linkPath, 'captain').expect(404);
      const issuedBeforeRevocation = await download(captainLink.body.url);
      expect(issuedBeforeRevocation.status).toBe(200);
      await issuedBeforeRevocation.arrayBuffer();
      await runtime
        .call(
          'post',
          `/v1/applications/${runtime.ids.otherApplication}/cv-download-link`,
          'otherCaptain',
        )
        .expect(200);

      const nextBytes = syntheticCv('Replacement synthetic CV');
      const next = await runtime.upload(nextBytes).expect(200);
      expect(next.body.id === first.body.id).toBe(false);
      await runtime
        .call(
          'post',
          `/v1/applications/${runtime.ids.otherApplication}/cv-download-link`,
          'otherCaptain',
        )
        .expect(404);
      const oldFile = await download(ownerLink.body.url);
      expect(oldFile.status).toBe(404);
      await oldFile.arrayBuffer();

      await runtime
        .call('put', `/v1/applications/${runtime.ids.application}/cv-sharing`)
        .send({ cvId: next.body.id })
        .expect(200);
      await runtime
        .call('post', `/v1/applications/${runtime.ids.application}/decision`, 'captain')
        .send({ decision: 'ACCEPT' })
        .expect(200);
      await runtime.call('post', linkPath, 'captain').expect(404);
      const applicantLink = await runtime.call('post', linkPath).expect(200);
      const currentFile = await download(applicantLink.body.url);
      expect(currentFile.status).toBe(200);
      expect(Buffer.from(await currentFile.arrayBuffer())).toEqual(nextBytes);

      const current = await runtime.database.cvDocument.findUniqueOrThrow({
        where: { id: next.body.id },
      });
      const expiring = await runtime.storage.createDownloadLink(current.objectKey, 1);
      // Exercise actual remote expiry, rather than changing the local clock.
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, Date.parse(expiring.expiresAt) - Date.now() + 1500)),
      );
      const expired = await download(expiring.url);
      expect(expired.status).toBe(403);
      await expired.arrayBuffer();

      await runtime.call('delete', `/v1/me/cv/${next.body.id}`).expect(204);
      await runtime.call('post', '/v1/me/cv/download-link').expect(404);
      const removedFile = await download(applicantLink.body.url);
      expect(removedFile.status).toBe(404);
      await removedFile.arrayBuffer();
      expect((await runtime.storage.listObjects(`cv/${runtime.ids.owner}/`)).keys).toHaveLength(0);
    }, 90_000);
  },
);
