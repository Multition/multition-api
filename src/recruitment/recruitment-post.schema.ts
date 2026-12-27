import type { SchemaObject } from '@nestjs/swagger';

import {
  Category,
  CompetitionVerificationStatus,
  ModerationClosedReason,
  ParticipationMode,
  PostStatus,
} from '../generated/prisma/enums.js';

const editablePostProperties: NonNullable<SchemaObject['properties']> = {
  role: { type: 'string', minLength: 1, maxLength: 80 },
  slotsTotal: { type: 'integer', minimum: 1 },
  description: { type: 'string', minLength: 1, maxLength: 3000 },
  requiredSkills: {
    type: 'array',
    maxItems: 12,
    uniqueItems: true,
    items: { type: 'string', minLength: 1, maxLength: 48 },
  },
  commitment: {
    type: 'object',
    additionalProperties: false,
    required: ['mode', 'minHoursPerWeek', 'maxHoursPerWeek'],
    properties: {
      mode: { type: 'string', enum: Object.values(ParticipationMode) },
      minHoursPerWeek: { type: 'integer', minimum: 0, maximum: 168 },
      maxHoursPerWeek: { type: 'integer', minimum: 0, maximum: 168 },
    },
  },
  goal: { type: ['string', 'null'], maxLength: 300 },
  closesAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
};

export const updateRecruitmentPostSchema: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: editablePostProperties,
};

const proposalSchema: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'organizerName', 'category', 'officialUrl'],
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 160 },
    organizerName: { type: 'string', minLength: 1, maxLength: 160 },
    category: { type: 'string', enum: Object.values(Category) },
    officialUrl: { type: 'string', format: 'uri', pattern: '^https://', maxLength: 2048 },
  },
};

const newTeamProperties = {
  name: { type: 'string', minLength: 1, maxLength: 100 },
  targetTeamSize: { type: 'integer', minimum: 2, maximum: 32767 },
} satisfies NonNullable<SchemaObject['properties']>;

export const publishRecruitmentPostSchema: SchemaObject = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['teamId', 'post'],
      properties: {
        teamId: { type: 'string', format: 'uuid' },
        post: {
          type: 'object',
          additionalProperties: false,
          required: [
            'role',
            'slotsTotal',
            'description',
            'requiredSkills',
            'commitment',
            'closesAt',
          ],
          properties: editablePostProperties,
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['newTeam', 'post'],
      properties: {
        newTeam: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'targetTeamSize', 'competitionId'],
              properties: {
                ...newTeamProperties,
                competitionId: { type: 'string', format: 'uuid' },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'targetTeamSize', 'competitionProposal'],
              properties: { ...newTeamProperties, competitionProposal: proposalSchema },
            },
          ],
        },
        post: {
          type: 'object',
          additionalProperties: false,
          required: [
            'role',
            'slotsTotal',
            'description',
            'requiredSkills',
            'commitment',
            'closesAt',
          ],
          properties: editablePostProperties,
        },
      },
    },
  ],
};

export const competitionReferenceSchema: SchemaObject = {
  type: 'object',
  required: ['id', 'title', 'category', 'coverImageUrl', 'verificationStatus', 'reviewReason'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    title: { type: 'string', minLength: 1, maxLength: 160 },
    category: { type: 'string', enum: Object.values(Category) },
    coverImageUrl: { type: ['string', 'null'], format: 'uri' },
    verificationStatus: { type: 'string', enum: Object.values(CompetitionVerificationStatus) },
    reviewReason: { type: ['string', 'null'] },
  },
};

const postSchema: SchemaObject = {
  type: 'object',
  required: [
    'id',
    'role',
    'team',
    'competition',
    'captain',
    'confirmedMemberCount',
    'targetTeamSize',
    'description',
    'requiredSkills',
    'commitment',
    'goal',
    'slotsTotal',
    'slotsFilled',
    'slotsRemaining',
    'status',
    'moderationClosedReason',
    'closesAt',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    ...editablePostProperties,
    id: { type: 'string', format: 'uuid' },
    team: {
      type: 'object',
      required: ['id', 'name'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        name: { type: 'string' },
      },
    },
    competition: competitionReferenceSchema,
    captain: {
      type: 'object',
      required: ['id', 'displayName', 'avatarUrl'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        displayName: { type: 'string' },
        avatarUrl: { type: ['string', 'null'], format: 'uri' },
      },
    },
    confirmedMemberCount: { type: 'integer', minimum: 1 },
    targetTeamSize: { type: 'integer', minimum: 2 },
    slotsFilled: { type: 'integer', minimum: 0 },
    slotsRemaining: { type: 'integer', minimum: 0 },
    status: { type: 'string', enum: Object.values(PostStatus) },
    moderationClosedReason: {
      type: ['string', 'null'],
      enum: [...Object.values(ModerationClosedReason), null],
    },
    createdAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
    updatedAt: { type: 'string', format: 'date-time', pattern: 'Z$' },
  },
};

export const managedRecruitmentPostSchema: SchemaObject = {
  allOf: [
    postSchema,
    {
      type: 'object',
      required: ['hasApplications', 'pendingApplicationCount'],
      properties: {
        hasApplications: { type: 'boolean' },
        pendingApplicationCount: { type: 'integer', minimum: 0 },
      },
    },
  ],
};

export const recruitmentPostPageSchema: SchemaObject = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array', items: postSchema },
    nextCursor: { type: ['string', 'null'] },
  },
};

export const managedRecruitmentPostPageSchema: SchemaObject = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array', items: managedRecruitmentPostSchema },
    nextCursor: { type: ['string', 'null'] },
  },
};

export const recruitmentPostDetailSchema: SchemaObject = {
  allOf: [
    postSchema,
    {
      type: 'object',
      required: ['viewer'],
      properties: {
        viewer: {
          type: 'object',
          required: ['applicationId', 'applyBlockedReason'],
          properties: {
            applicationId: { type: ['string', 'null'], format: 'uuid' },
            canReapply: {
              type: 'boolean',
              description: 'True only when the caller withdrew an earlier attempt and may apply again.',
            },
            applyBlockedReason: {
              type: ['string', 'null'],
              enum: ['APPLICATION_EXISTS', 'ALREADY_IN_TEAM', 'POST_NOT_OPEN', null],
            },
          },
        },
      },
    },
  ],
};
