import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn(), sign: vi.fn(), destroy: vi.fn() }));
vi.mock('@aws-sdk/client-s3', async (original) => {
  const actual = await original<typeof import('@aws-sdk/client-s3')>();
  return {
    ...actual,
    S3Client: vi.fn(
      class {
        send = mocks.send;
        destroy = mocks.destroy;
      },
    ),
  };
});
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: mocks.sign }));

describe('private R2 SDK adapter', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('R2_ENDPOINT', `https://${'0'.repeat(32)}.r2.cloudflarestorage.com`);
    vi.stubEnv('R2_BUCKET', 'synthetic-private-cv');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'synthetic-access-key');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'synthetic-secret-key');
    mocks.send.mockResolvedValue({});
    mocks.sign.mockResolvedValue('https://example.invalid/signed-test-url');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  async function adapter() {
    const { R2StorageService } = await import('../src/storage/r2-storage.service.js');
    const sdk = await import('@aws-sdk/client-s3');
    return { storage: new R2StorageService(), sdk };
  }

  it('initializes lazily with static R2 credentials, reuses the client and destroys it', async () => {
    const { storage, sdk } = await adapter();
    expect(sdk.S3Client).not.toHaveBeenCalled();
    await storage.upload('cv/test.pdf', Buffer.from('test'), 'application/pdf');
    await storage.deleteObject('cv/test.pdf');
    expect(sdk.S3Client).toHaveBeenCalledTimes(1);
    expect(sdk.S3Client).toHaveBeenCalledWith({
      endpoint: `https://${'0'.repeat(32)}.r2.cloudflarestorage.com`,
      region: 'auto',
      credentials: { accessKeyId: 'synthetic-access-key', secretAccessKey: 'synthetic-secret-key' },
      maxAttempts: 2,
    });
    expect(mocks.send.mock.calls[0]![0]).toBeInstanceOf(sdk.PutObjectCommand);
    expect(mocks.send.mock.calls[0]![0].input).toMatchObject({
      Key: 'cv/test.pdf',
      Bucket: 'synthetic-private-cv',
      ContentType: 'application/pdf',
      ContentLength: 4,
      CacheControl: 'private, no-store',
    });
    expect(mocks.send.mock.calls[0]![1].abortSignal).toBeInstanceOf(AbortSignal);
    expect(mocks.send.mock.calls[1]![0]).toBeInstanceOf(sdk.DeleteObjectCommand);
    storage.onModuleDestroy();
    expect(mocks.destroy).toHaveBeenCalledOnce();
  });

  it('signs locally with an expiry matching the SDK signing time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2026-12-19T12:00:00.999Z');
    const { storage } = await adapter();
    const link = await storage.createDownloadLink('cv/test.pdf', 120);
    expect(link).toEqual({
      url: 'https://example.invalid/signed-test-url',
      expiresAt: '2026-12-19T12:02:00.000Z',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.sign.mock.calls[0]![1].input).toMatchObject({
      Key: 'cv/test.pdf',
      ResponseCacheControl: 'private, no-store',
    });
    expect(mocks.sign.mock.calls[0]![2]).toEqual({
      expiresIn: 120,
      signingDate: new Date('2026-12-19T12:00:00Z'),
    });
  });

  it.each(['upload', 'delete', 'sign', 'list'])('sanitizes %s errors', async (operation) => {
    mocks.send.mockRejectedValue(new Error('synthetic-secret-key https://private.example/signed'));
    mocks.sign.mockRejectedValue(new Error('synthetic-secret-key'));
    const { storage } = await adapter();
    const calls = {
      upload: () => storage.upload('cv/test.pdf', Buffer.from('test'), 'application/pdf'),
      delete: () => storage.deleteObject('cv/test.pdf'),
      sign: () => storage.createDownloadLink('cv/test.pdf', 120),
      list: () => storage.listObjects('cv/'),
    };
    try {
      await calls[operation as keyof typeof calls]();
      throw new Error('Expected storage failure');
    } catch (error) {
      expect(error).toMatchObject({ problem: { status: 503, code: 'SERVICE_UNAVAILABLE' } });
      expect(JSON.stringify(error)).not.toContain('synthetic-secret-key');
      expect(JSON.stringify(error)).not.toContain('private.example');
    }
  });

  it.each([
    ['R2_ENDPOINT', ''],
    ['R2_BUCKET', ''],
    ['R2_ACCESS_KEY_ID', ''],
    ['R2_SECRET_ACCESS_KEY', ''],
    ['R2_ENDPOINT', 'https://example.org'],
    ['R2_ENDPOINT', `http://${'0'.repeat(32)}.r2.cloudflarestorage.com`],
  ])('fails only when storage is used with invalid or missing %s', async (name, value) => {
    vi.stubEnv(name, value);
    const { storage, sdk } = await adapter();
    expect(sdk.S3Client).not.toHaveBeenCalled();
    await expect(storage.deleteObject('cv/test.pdf')).rejects.toMatchObject({
      problem: { status: 503, code: 'SERVICE_UNAVAILABLE' },
    });
    expect(sdk.S3Client).not.toHaveBeenCalled();
  });

  it('enumerates keys by explicit prefix and continuation token for maintenance', async () => {
    mocks.send.mockResolvedValue({
      Contents: [{ Key: 'cv/a.pdf' }, {}],
      NextContinuationToken: 'next',
    });
    const { storage, sdk } = await adapter();
    expect(await storage.listObjects('cv/', 'previous')).toEqual({
      keys: ['cv/a.pdf'],
      nextToken: 'next',
    });
    expect(mocks.send.mock.calls[0]![0]).toBeInstanceOf(sdk.ListObjectsV2Command);
    expect(mocks.send.mock.calls[0]![0].input).toMatchObject({
      Prefix: 'cv/',
      ContinuationToken: 'previous',
      MaxKeys: 100,
    });
  });
});
