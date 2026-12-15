import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ChatRequestsService } from './chat-requests.service.js';
import { ChatRequestDecisionDto, ListChatRequestsQuery, SendChatRequestDto } from './dto.js';
import type { ChatRequest, ChatRequestPage } from './mappers.js';

@ApiTags('Messaging')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/chat-requests')
export class ChatRequestsController {
  constructor(@Inject(ChatRequestsService) private readonly chatRequests: ChatRequestsService) {}

  @Get()
  @ApiOperation({ operationId: 'listChatRequests', summary: "List the caller's incoming or outgoing chat requests" })
  list(@Req() request: AuthenticatedRequest, @Query() query: ListChatRequestsQuery): Promise<ChatRequestPage> {
    return this.chatRequests.list(request.auth.userId, query);
  }

  @Post()
  @ApiOperation({ operationId: 'sendChatRequest', summary: 'Send the first message as a direct chat request' })
  async send(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: SendChatRequestDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ChatRequest> {
    const result = await this.chatRequests.send(request.auth.userId, request.path, key, body);
    response.status(result.status);
    if (result.status === 201) response.setHeader('Location', `/v1/chat-requests/${result.body.id}`);
    return result.body;
  }

  @Get(':requestId')
  @ApiOperation({ operationId: 'getChatRequest', summary: 'View a direct chat request and its current state' })
  get(@Req() request: AuthenticatedRequest, @Param('requestId', ParseUUIDPipe) requestId: string): Promise<ChatRequest> {
    return this.chatRequests.get(request.auth.userId, requestId);
  }

  @Post(':requestId/decision')
  @HttpCode(200)
  @ApiOperation({ operationId: 'decideChatRequest', summary: 'Accept, ignore or block a chat request' })
  decide(
    @Req() request: AuthenticatedRequest,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: ChatRequestDecisionDto,
  ): Promise<ChatRequest> {
    return this.chatRequests.decide(request.auth.userId, requestId, body.decision);
  }
}
