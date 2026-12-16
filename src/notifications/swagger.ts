import type { SchemaObject } from '@nestjs/swagger';

import { pageOf, timestamp, userSummary, uuid } from '../messaging/swagger.js';
import { NotificationType } from '../generated/prisma/enums.js';

const target: SchemaObject = {
  type: 'object',
  required: ['kind', 'id'],
  properties: {
    kind: { type: 'string', enum: ['COMPETITION', 'TEAM', 'RECRUITMENT_POST', 'APPLICATION', 'CHAT_REQUEST', 'CONVERSATION'] },
    id: uuid,
  },
};

export const notificationSchema: SchemaObject = {
  type: 'object',
  required: ['id', 'type', 'actor', 'target', 'createdAt', 'readAt'],
  properties: {
    id: uuid,
    type: { type: 'string', enum: Object.values(NotificationType) },
    actor: { anyOf: [userSummary, { type: 'null' }], description: 'Null when the system triggered the event.' },
    target: target,
    createdAt: timestamp,
    readAt: { anyOf: [timestamp, { type: 'null' }] },
  },
};

const page = pageOf(notificationSchema);
export const notificationPageSchema: SchemaObject = {
  ...page,
  required: [...(page.required ?? []), 'unreadCount'],
  properties: {
    ...page.properties,
    unreadCount: { type: 'integer', minimum: 0, description: 'Total unread notifications across the caller\'s inbox.' },
  },
};

export const markNotificationReadBody = {
  type: 'object',
  additionalProperties: false,
  required: ['read'],
  properties: { read: { type: 'boolean', const: true } },
  example: { read: true },
};
