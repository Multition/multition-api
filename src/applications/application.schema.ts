import type { SchemaObject } from '@nestjs/swagger';

import { ApplicationClosedReason, ApplicationStatus } from '../generated/prisma/enums.js';
import { pageOf, timestamp, userSummary, uuid } from '../messaging/swagger.js';
import { competitionReferenceSchema } from '../recruitment/recruitment-post.schema.js';

export const submitApplicationSchema: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  properties: {
    message: {
      type: ['string', 'null'],
      maxLength: 1000,
      description: 'Optional short note. An omitted or blank note is stored as null.',
    },
    cvId: {
      type: ['string', 'null'],
      format: 'uuid',
      description: 'A specific active CV to share. An omitted or null ID grants no consent.',
    },
  },
};

export const applicationSchema: SchemaObject = {
  type: 'object',
  required: [
    'id',
    'post',
    'applicant',
    'status',
    'closedReason',
    'message',
    'cvShared',
    'canDownloadCv',
    'createdAt',
    'resolvedAt',
    'membershipEndedAt',
  ],
  properties: {
    id: uuid,
    post: {
      type: 'object',
      required: ['id', 'role', 'team', 'competition'],
      properties: {
        id: uuid,
        role: { type: 'string', minLength: 1, maxLength: 80 },
        team: {
          type: 'object',
          required: ['id', 'name'],
          properties: { id: uuid, name: { type: 'string' } },
        },
        competition: competitionReferenceSchema,
      },
    },
    applicant: userSummary,
    status: { type: 'string', enum: Object.values(ApplicationStatus) },
    closedReason: {
      type: ['string', 'null'],
      enum: [...Object.values(ApplicationClosedReason), null],
    },
    message: { type: ['string', 'null'], maxLength: 1000 },
    cvShared: {
      type: 'boolean',
      description: 'Consent still refers to an active CV. It may remain recorded after resolution.',
    },
    canDownloadCv: {
      type: 'boolean',
      description:
        'Whether the current caller may ask for a fresh link at the time of this response.',
    },
    createdAt: timestamp,
    resolvedAt: { type: ['string', 'null'], format: 'date-time', pattern: 'Z$' },
    membershipEndedAt: { type: ['string', 'null'], format: 'date-time', pattern: 'Z$' },
  },
};

export const applicationPageSchema: SchemaObject = pageOf(applicationSchema);

export const applicationDecisionSchema: SchemaObject = {
  type: 'object',
  required: ['decision'],
  additionalProperties: false,
  properties: { decision: { type: 'string', enum: ['ACCEPT', 'REJECT'] } },
};
