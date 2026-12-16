import type { SchemaObject } from '@nestjs/swagger';

import {
  Category,
  CompetitionVerificationStatus,
  ParticipationMode,
} from '../generated/prisma/enums.js';

const summarySchema = {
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
} satisfies SchemaObject;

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

export const competitionReviewSchema: SchemaObject = {
  allOf: [
    competitionSchema,
    {
      type: 'object',
      required: ['mergedIntoCompetitionId', 'latestRecruitmentPost'],
      properties: {
        mergedIntoCompetitionId: { type: ['string', 'null'], format: 'uuid' },
        latestRecruitmentPost: {
          description:
            'Most recently published post still linked to this record, including closed posts.',
          anyOf: [
            {
              type: 'object',
              required: ['id', 'role', 'team', 'competition'],
              properties: {
                id: { type: 'string', format: 'uuid' },
                role: { type: 'string', minLength: 1, maxLength: 80 },
                team: {
                  type: 'object',
                  required: ['id', 'name'],
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    name: { type: 'string' },
                  },
                },
                competition: {
                  type: 'object',
                  required: [
                    'id',
                    'title',
                    'category',
                    'coverImageUrl',
                    'verificationStatus',
                    'reviewReason',
                  ],
                  properties: {
                    id: summarySchema.properties.id,
                    title: summarySchema.properties.title,
                    category: summarySchema.properties.category,
                    coverImageUrl: summarySchema.properties.coverImageUrl,
                    verificationStatus: summarySchema.properties.verificationStatus,
                    reviewReason: summarySchema.properties.reviewReason,
                  },
                },
              },
            },
            { type: 'null' },
          ],
        },
      },
    },
  ],
};

export const competitionReviewPageSchema: SchemaObject = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array', items: competitionReviewSchema },
    nextCursor: { type: ['string', 'null'] },
  },
};

const competitionCorrectionsSchema: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    title: summarySchema.properties.title,
    organizerName: summarySchema.properties.organizerName,
    category: summarySchema.properties.category,
    officialUrl: { type: 'string', format: 'uri', pattern: '^https://', maxLength: 2048 },
    description: { type: 'string', maxLength: 3000 },
    coverImageUrl: {
      type: ['string', 'null'],
      format: 'uri',
      pattern: '^https://',
      maxLength: 2048,
    },
    locationLabel: { type: ['string', 'null'], minLength: 1, maxLength: 120 },
    mode: summarySchema.properties.mode,
    registrationDeadlineAt: summarySchema.properties.registrationDeadlineAt,
    minTeamSize: { type: ['integer', 'null'], minimum: 1, maximum: 32767 },
    maxTeamSize: { type: ['integer', 'null'], minimum: 1, maximum: 32767 },
    featured: { type: 'boolean' },
  },
};

export const competitionReviewInputSchema: SchemaObject = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['VERIFY'] },
        changes: competitionCorrectionsSchema,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'changes'],
      properties: {
        action: { type: 'string', enum: ['UPDATE'] },
        changes: competitionCorrectionsSchema,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'canonicalCompetitionId'],
      properties: {
        action: { type: 'string', enum: ['MERGE'] },
        canonicalCompetitionId: { type: 'string', format: 'uuid' },
        closeConflictingTeams: {
          type: 'boolean',
          default: false,
          description: 'Explicitly allow closure of recruiting posts for conflicting teams.',
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'reason'],
      properties: {
        action: { type: 'string', enum: ['REJECT'] },
        reason: { type: 'string', minLength: 1, maxLength: 500 },
      },
    },
  ],
};
