import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ApiJsonBody, ApiPageQuery, ApiProblems, ApiUuidPath } from '../messaging/swagger.js';
import { ListNotificationsQuery, MarkNotificationReadDto } from './dto.js';
import type { Notification, NotificationPage } from './notification.mapper.js';
import { NotificationsService } from './notifications.service.js';
import { markNotificationReadBody, notificationPageSchema, notificationSchema } from './swagger.js';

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

  @Patch(':notificationId')
  @ApiOperation({ operationId: 'markNotificationRead', summary: 'Mark an inbox notification as read' })
  @ApiUuidPath('notificationId')
  @ApiJsonBody(markNotificationReadBody)
  @ApiOkResponse({ description: 'Read notification. Repeating the request keeps the first readAt.', schema: notificationSchema })
  @ApiProblems(400, 403, 404, 422)
  markRead(
    @Req() request: AuthenticatedRequest,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
    @Body() _body: MarkNotificationReadDto,
  ): Promise<Notification> {
    return this.notifications.markRead(request.auth.userId, notificationId.toLowerCase());
  }

  @Delete(':notificationId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteNotification', summary: 'Remove a notification from the caller’s inbox' })
  @ApiUuidPath('notificationId')
  @ApiNoContentResponse({ description: 'Notification removed from the inbox.' })
  @ApiProblems(400, 403, 404)
  dismiss(@Req() request: AuthenticatedRequest, @Param('notificationId', ParseUUIDPipe) id: string) {
    return this.notifications.dismiss(request.auth.userId, id);
  }
}
