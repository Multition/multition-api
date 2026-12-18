import type { SchemaObject } from '@nestjs/swagger';

import { profileSchema } from './profile.schema.js';

const id = { type: 'string', format: 'uuid' } as const;
const timestamp = { type: 'string', format: 'date-time', pattern: 'Z$' } as const;

export const meSchema: SchemaObject = {
  type: 'object',
  required: ['userId', 'profile', 'cv', 'canModerateCompetitions'],
  properties: {
    userId: id,
    canModerateCompetitions: { type: 'boolean' },
    cv: {
      type: ['object', 'null'],
      required: ['id', 'fileName', 'sizeBytes', 'uploadedAt'],
      properties: {
        id,
        fileName: { type: 'string' },
        sizeBytes: { type: 'integer', minimum: 1, maximum: 5_000_000 },
        uploadedAt: timestamp,
      },
    },
    profile: {
      ...profileSchema,
      type: ['object', 'null'],
    },
  },
};
