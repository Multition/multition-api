import { Controller, Get, Inject, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ConversationsService } from './conversations.service.js';
import { ListConversationsQuery } from './dto.js';
import type { Conversation, ConversationPage } from './mappers.js';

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
}
