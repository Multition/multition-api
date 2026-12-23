import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { hashJsonPayload } from '../idempotency/idempotency.service.js';
import { ConversationsService } from './conversations.service.js';
import { conversationKinds, ListConversationsQuery, MarkConversationReadDto, PageQuery, SendMessageDto } from './dto.js';
import type { Conversation, ConversationPage, Message, MessagePage } from './mappers.js';
import {
  ApiCreatedOrReplayed, ApiEnumQuery, ApiIdempotencyKey, ApiJsonBody, ApiPageQuery, ApiProblems, ApiUuidPath,
  conversationPageSchema, conversationSchema, messagePageSchema, messageSchema, sendMessageBody, uuid,
} from './swagger.js';

@ApiTags('Messaging')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/conversations')
export class ConversationsController {
  constructor(@Inject(ConversationsService) private readonly conversations: ConversationsService) {}

  @Get()
  @ApiOperation({ operationId: 'listConversations', summary: 'List accessible direct and team conversations' })
  @ApiEnumQuery('kind', conversationKinds)
  @ApiPageQuery()
  @ApiOkResponse({ description: 'Page of conversations the caller may access.', schema: conversationPageSchema })
  @ApiProblems(400, 403, 422)
  list(@Req() request: AuthenticatedRequest, @Query() query: ListConversationsQuery): Promise<ConversationPage> {
    return this.conversations.list(request.auth.userId, query);
  }

  @Get('unread')
  @ApiOperation({ operationId: 'getMessagingUnread', summary: 'List unread conversations and incoming pending requests' })
  @ApiOkResponse({ schema: {
    type: 'object', required: ['conversationIds', 'requestIds'], properties: {
      conversationIds: { type: 'array', items: uuid }, requestIds: { type: 'array', items: uuid },
    },
  } })
  @ApiProblems(403)
  unread(@Req() request: AuthenticatedRequest) {
    return this.conversations.unread(request.auth.userId);
  }

  @Patch(':conversationId/read')
  @HttpCode(204)
  @ApiOperation({ operationId: 'markConversationRead', summary: 'Mark messages through the last displayed message as read' })
  @ApiUuidPath('conversationId')
  @ApiJsonBody({ type: 'object', required: ['messageId'], additionalProperties: false, properties: { messageId: uuid } })
  @ApiNoContentResponse({ description: 'Read state updated.' })
  @ApiProblems(400, 403, 404, 422)
  read(@Req() request: AuthenticatedRequest, @Param('conversationId', ParseUUIDPipe) id: string, @Body() body: MarkConversationReadDto) {
    return this.conversations.markRead(request.auth.userId, id, body.messageId);
  }

  @Get(':conversationId')
  @ApiOperation({ operationId: 'getConversation', summary: 'Open an accessible conversation' })
  @ApiUuidPath('conversationId')
  @ApiOkResponse({ description: 'Conversation header and its latest message, if any.', schema: conversationSchema })
  @ApiProblems(400, 403, 404)
  get(
    @Req() request: AuthenticatedRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<Conversation> {
    return this.conversations.get(request.auth.userId, conversationId);
  }

  @Get(':conversationId/messages')
  @ApiOperation({ operationId: 'listMessages', summary: 'Load the latest messages or page through older history' })
  @ApiUuidPath('conversationId')
  @ApiPageQuery()
  @ApiOkResponse({ description: 'Page of text messages, newest first.', schema: messagePageSchema })
  @ApiProblems(400, 403, 404, 422)
  listMessages(
    @Req() request: AuthenticatedRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() query: PageQuery,
  ): Promise<MessagePage> {
    return this.conversations.listMessages(request.auth.userId, conversationId, query);
  }

  @Post(':conversationId/messages')
  @ApiOperation({ operationId: 'sendMessage', summary: 'Send a text message to an accessible conversation' })
  @ApiUuidPath('conversationId')
  @ApiIdempotencyKey()
  @ApiJsonBody(sendMessageBody)
  @ApiCreatedOrReplayed(messageSchema, 'Message saved.')
  @ApiProblems(400, 403, 404, 409, 422)
  async sendMessage(
    @Req() request: AuthenticatedRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: SendMessageDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Message> {
    const result = await this.conversations.sendMessage(
      request.auth.userId, conversationId.toLowerCase(), key, body, hashJsonPayload(request.body),
    );
    response.status(result.status);
    return result.body;
  }
}
