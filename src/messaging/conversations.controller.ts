import { Body, Controller, Get, Headers, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ConversationsService } from './conversations.service.js';
import { ListConversationsQuery, PageQuery, SendMessageDto } from './dto.js';
import type { Conversation, ConversationPage, Message, MessagePage } from './mappers.js';

@ApiTags('Messaging')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/conversations')
export class ConversationsController {
  constructor(@Inject(ConversationsService) private readonly conversations: ConversationsService) {}

  @Get()
  @ApiOperation({ operationId: 'listConversations', summary: 'List accessible direct and team conversations' })
  list(@Req() request: AuthenticatedRequest, @Query() query: ListConversationsQuery): Promise<ConversationPage> {
    return this.conversations.list(request.auth.userId, query);
  }

  @Get(':conversationId')
  @ApiOperation({ operationId: 'getConversation', summary: 'Open an accessible conversation' })
  get(
    @Req() request: AuthenticatedRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<Conversation> {
    return this.conversations.get(request.auth.userId, conversationId);
  }

  @Get(':conversationId/messages')
  @ApiOperation({ operationId: 'listMessages', summary: 'Load the latest messages or page through older history' })
  listMessages(
    @Req() request: AuthenticatedRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() query: PageQuery,
  ): Promise<MessagePage> {
    return this.conversations.listMessages(request.auth.userId, conversationId, query);
  }

  @Post(':conversationId/messages')
  @ApiOperation({ operationId: 'sendMessage', summary: 'Send a text message to an accessible conversation' })
  async sendMessage(
    @Req() request: AuthenticatedRequest,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: SendMessageDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Message> {
    const result = await this.conversations.sendMessage(request.auth.userId, request.path, conversationId, key, body);
    response.status(result.status);
    return result.body;
  }
}
