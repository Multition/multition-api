import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { z } from 'zod';

import { env } from '../config/env.js';
import { ApiProblem } from '../http/api-problem.js';

const settingsSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).refine((value) => {
    if (!URL.canParse(value)) {
      return false;
    }
    const url = new URL(value);
    return (
      url.hostname.endsWith('.r2.cloudflarestorage.com') &&
      url.pathname === '/' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash
    );
  }),
  bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  accessKeyId: z.string().trim().min(1),
  secretAccessKey: z.string().trim().min(1),
});

function unavailable() {
  return new ApiProblem({
    status: 503,
    code: 'SERVICE_UNAVAILABLE',
    title: 'Private storage unavailable',
    detail: 'The private file operation could not be completed. Try again later.',
  });
}

@Injectable()
export class R2StorageService implements OnModuleDestroy {
  private client?: S3Client;
  private bucket?: string;

  private connection() {
    if (this.client && this.bucket) {
      return { client: this.client, bucket: this.bucket };
    }
    const settings = settingsSchema.safeParse({
      endpoint: env.R2_ENDPOINT,
      bucket: env.R2_BUCKET,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    });
    if (!settings.success) {
      // Zod and SDK errors can contain credentials or request URLs; never expose them.
      throw unavailable();
    }
    const { endpoint, bucket, accessKeyId, secretAccessKey } = settings.data;
    this.client = new S3Client({
      endpoint,
      region: 'auto',
      credentials: { accessKeyId, secretAccessKey },
      maxAttempts: 2,
    });
    this.bucket = bucket;
    return { client: this.client, bucket };
  }

  async upload(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const { client, bucket } = this.connection();
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: bytes,
          ContentLength: bytes.byteLength,
          ContentType: contentType,
          CacheControl: 'private, no-store',
        }),
        { abortSignal: AbortSignal.timeout(15_000) },
      );
    } catch {
      throw unavailable();
    }
  }

  async deleteObject(key: string): Promise<void> {
    const { client, bucket } = this.connection();
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw unavailable();
    }
  }

  async createDownloadLink(key: string, lifetimeSeconds: number) {
    const { client, bucket } = this.connection();
    const signingDate = new Date(Math.floor(Date.now() / 1000) * 1000);
    try {
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseCacheControl: 'private, no-store',
        }),
        { expiresIn: lifetimeSeconds, signingDate },
      );
      return {
        url,
        expiresAt: new Date(signingDate.getTime() + lifetimeSeconds * 1000).toISOString(),
      };
    } catch {
      throw unavailable();
    }
  }

  /** Paginated enumeration for explicit maintenance, never for an API request. */
  async listObjects(prefix: string, continuationToken?: string) {
    const { client, bucket } = this.connection();
    try {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
          MaxKeys: 100,
        }),
        { abortSignal: AbortSignal.timeout(15_000) },
      );
      return {
        keys: (page.Contents ?? []).flatMap((item) => (item.Key ? [item.Key] : [])),
        nextToken: page.NextContinuationToken,
      };
    } catch {
      throw unavailable();
    }
  }

  onModuleDestroy() {
    this.client?.destroy();
  }
}
