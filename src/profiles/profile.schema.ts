import type { SchemaObject } from '@nestjs/swagger';

import { Category, EvidenceKind, ParticipationMode } from '../generated/prisma/enums.js';

const nullableText = { type: ['string', 'null'] };

export const profileInputSchema: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: [
    'displayName',
    'school',
    'bio',
    'desiredRole',
    'availability',
    'goal',
    'skills',
    'interests',
    'evidence',
  ],
  properties: {
    displayName: { type: 'string', minLength: 1, maxLength: 80 },
    school: { ...nullableText, maxLength: 120 },
    bio: { ...nullableText, maxLength: 500 },
    desiredRole: { ...nullableText, minLength: 1, maxLength: 80 },
    goal: { ...nullableText, maxLength: 300 },
    availability: {
      type: ['object', 'null'],
      additionalProperties: false,
      description: 'The minimum must be less than or equal to the maximum.',
      required: ['mode', 'minHoursPerWeek', 'maxHoursPerWeek'],
      properties: {
        mode: { type: 'string', enum: Object.values(ParticipationMode) },
        minHoursPerWeek: { type: 'integer', minimum: 0, maximum: 168 },
        maxHoursPerWeek: { type: 'integer', minimum: 0, maximum: 168 },
      },
    },
    skills: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 48 },
    },
    interests: {
      type: 'array',
      uniqueItems: true,
      items: { type: 'string', enum: Object.values(Category) },
    },
    evidence: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'label', 'url'],
        properties: {
          kind: { type: 'string', enum: Object.values(EvidenceKind) },
          label: { type: 'string', minLength: 1, maxLength: 100 },
          description: { ...nullableText, maxLength: 500 },
          url: { type: 'string', format: 'uri', pattern: '^https://', maxLength: 2048 },
        },
      },
    },
  },
};

export const profileSchema: SchemaObject = {
  type: 'object',
  required: ['userId', 'avatarUrl', 'updatedAt', 'data'],
  properties: {
    userId: { type: 'string', format: 'uuid' },
    avatarUrl: { ...nullableText, format: 'uri' },
    updatedAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
    data: profileInputSchema,
  },
};
