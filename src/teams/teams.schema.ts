import type { SchemaObject } from '@nestjs/swagger';

import { TeamRole } from '../generated/prisma/enums.js';
import { competitionReferenceSchema } from '../recruitment/recruitment-post.schema.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const membershipSchema: SchemaObject = {
  type: 'object',
  required: ['id', 'user', 'role', 'recruitedRole', 'joinedAt'],
  properties: {
    id: uuid,
    user: {
      type: 'object',
      required: ['id', 'displayName', 'avatarUrl'],
      properties: {
        id: uuid,
        displayName: { type: 'string' },
        avatarUrl: { type: ['string', 'null'], format: 'uri' },
      },
    },
    role: { type: 'string', enum: Object.values(TeamRole) },
    recruitedRole: { type: ['string', 'null'], minLength: 1, maxLength: 80 },
    joinedAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
  },
};

const myTeamSchema: SchemaObject = {
  type: 'object',
  required: ['team', 'membership', 'conversationId'],
  properties: {
    team: {
      type: 'object',
      required: ['id', 'name', 'competition', 'confirmedMemberCount', 'targetTeamSize'],
      properties: {
        id: uuid,
        name: { type: 'string' },
        competition: competitionReferenceSchema,
        confirmedMemberCount: { type: 'integer', minimum: 1 },
        targetTeamSize: { type: 'integer', minimum: 2 },
      },
    },
    membership: membershipSchema,
    conversationId: uuid,
  },
};

export const myTeamPageSchema: SchemaObject = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array', items: myTeamSchema },
    nextCursor: { type: ['string', 'null'] },
  },
};

export const teamDetailSchema: SchemaObject = {
  allOf: [
    myTeamSchema,
    {
      type: 'object',
      required: ['members', 'openReservedSeats', 'availableToPublish'],
      properties: {
        members: { type: 'array', items: membershipSchema },
        openReservedSeats: { type: 'integer', minimum: 0 },
        availableToPublish: { type: 'integer', minimum: 0 },
      },
    },
  ],
};
