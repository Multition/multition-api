import type { SchemaObject } from '@nestjs/swagger';

import { cvMetadataSchema } from './cv.schema.js';
import { profileSchema } from './profile.schema.js';

const id = { type: 'string', format: 'uuid' } as const;

export const meSchema: SchemaObject = {
  type: 'object',
  required: ['userId', 'profile', 'cv', 'canModerateCompetitions'],
  properties: {
    userId: id,
    canModerateCompetitions: { type: 'boolean' },
    cv: {
      ...cvMetadataSchema,
      type: ['object', 'null'],
    },
    profile: {
      ...profileSchema,
      type: ['object', 'null'],
    },
  },
};
