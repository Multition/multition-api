import type { SchemaObject } from '@nestjs/swagger';

export const cvMetadataSchema: SchemaObject = {
  type: 'object',
  required: ['id', 'fileName', 'sizeBytes', 'uploadedAt'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    fileName: { type: 'string' },
    sizeBytes: { type: 'integer', minimum: 1, maximum: 5_000_000 },
    uploadedAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
  },
};

export const cvDownloadLinkSchema: SchemaObject = {
  type: 'object',
  required: ['url', 'expiresAt'],
  properties: {
    url: { type: 'string', format: 'uri', pattern: '^https://' },
    expiresAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
  },
};

export const cvSharingSchema: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['cvId'],
  properties: { cvId: { type: ['string', 'null'], format: 'uuid' } },
};
