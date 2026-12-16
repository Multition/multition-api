import { Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ApiPageQuery, ApiProblems } from '../messaging/swagger.js';
import { ListNotificationsQuery } from './dto.js';
import type { NotificationPage } from './notification.mapper.js';
import { NotificationsService } from './notifications.service.js';
import { notificationPageSchema } from './swagger.js';

@ApiTags('Notifications')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/notifications')
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ operationId: 'listNotifications', summary: "List the caller's in-app notifications and unread count" })
  @ApiQuery({ name: 'unreadOnly', required: false, schema: { type: 'boolean', default: false } })
  @ApiPageQuery()
  @ApiOkResponse({ description: 'Notifications, newest first, and the total unread count.', schema: notificationPageSchema })
  @ApiProblems(400, 403, 422)
  list(@Req() request: AuthenticatedRequest, @Query() query: ListNotificationsQuery): Promise<NotificationPage> {
    return this.notifications.list(request.auth.userId, query);
  }
}
