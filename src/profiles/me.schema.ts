import type { SchemaObject } from '@nestjs/swagger';

import { Category, EvidenceKind, ParticipationMode } from '../generated/prisma/enums.js';

const id = { type: 'string', format: 'uuid' } as const;
const timestamp = { type: 'string', format: 'date-time', pattern: 'Z$' } as const;
const nullableText = { type: ['string', 'null'] };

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
      type: ['object', 'null'],
      required: ['userId', 'avatarUrl', 'updatedAt', 'data'],
      properties: {
        userId: id,
        avatarUrl: { ...nullableText, format: 'uri' },
        updatedAt: timestamp,
        data: {
          type: 'object',
          required: ['displayName', 'school', 'bio', 'desiredRole', 'availability', 'goal', 'skills', 'interests', 'evidence'],
          properties: {
            displayName: { type: 'string' },
            school: nullableText,
            bio: nullableText,
            desiredRole: nullableText,
            goal: nullableText,
            availability: {
              type: ['object', 'null'],
              required: ['mode', 'minHoursPerWeek', 'maxHoursPerWeek'],
              properties: {
                mode: { type: 'string', enum: Object.values(ParticipationMode) },
                minHoursPerWeek: { type: 'integer', minimum: 0, maximum: 168 },
                maxHoursPerWeek: { type: 'integer', minimum: 0, maximum: 168 },
              },
            },
            skills: { type: 'array', items: { type: 'string' } },
            interests: { type: 'array', items: { type: 'string', enum: Object.values(Category) } },
            evidence: {
              type: 'array',
              items: {
                type: 'object',
                required: ['kind', 'label', 'url'],
                properties: {
                  kind: { type: 'string', enum: Object.values(EvidenceKind) },
                  label: { type: 'string' },
                  description: nullableText,
                  url: { type: 'string', format: 'uri', pattern: '^https://' },
                },
              },
            },
          },
        },
      },
    },
  },
};
