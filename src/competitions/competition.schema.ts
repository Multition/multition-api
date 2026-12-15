import type { SchemaObject } from '@nestjs/swagger';

import {
  Category,
  CompetitionVerificationStatus,
  ParticipationMode,
} from '../generated/prisma/enums.js';

const summarySchema: SchemaObject = {
  type: 'object',
  required: [
    'id',
    'title',
    'category',
    'coverImageUrl',
    'verificationStatus',
    'reviewReason',
    'organizerName',
    'locationLabel',
    'mode',
    'registrationDeadlineAt',
    'featured',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    title: { type: 'string', minLength: 1, maxLength: 160 },
    category: { type: 'string', enum: Object.values(Category) },
    coverImageUrl: { type: ['string', 'null'], format: 'uri' },
    verificationStatus: { type: 'string', enum: Object.values(CompetitionVerificationStatus) },
    reviewReason: { type: ['string', 'null'] },
    organizerName: { type: 'string', minLength: 1, maxLength: 160 },
    locationLabel: { type: ['string', 'null'] },
    mode: { type: ['string', 'null'], enum: [...Object.values(ParticipationMode), null] },
    registrationDeadlineAt: { type: ['string', 'null'], format: 'date-time', pattern: 'Z$' },
    featured: { type: 'boolean' },
  },
};

export const competitionPageSchema: SchemaObject = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array', items: summarySchema },
    nextCursor: { type: ['string', 'null'] },
  },
};

export const competitionSchema: SchemaObject = {
  allOf: [
    summarySchema,
    {
      type: 'object',
      required: ['description', 'officialUrl', 'minTeamSize', 'maxTeamSize'],
      properties: {
        description: { type: 'string' },
        officialUrl: { type: 'string', format: 'uri', pattern: '^https://', maxLength: 2048 },
        minTeamSize: { type: ['integer', 'null'], minimum: 1 },
        maxTeamSize: { type: ['integer', 'null'], minimum: 1 },
      },
    },
  ],
};
