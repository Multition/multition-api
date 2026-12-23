import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { hashJsonPayload } from '../idempotency/idempotency.service.js';
import { ChatRequestsService } from './chat-requests.service.js';
import { chatRequestDirections, ChatRequestDecisionDto, chatRequestStatuses, ListChatRequestsQuery, SendChatRequestDto } from './dto.js';
import type { ChatRequest, ChatRequestPage } from './mappers.js';
import {
  ApiCreatedOrReplayed, ApiEnumQuery, ApiIdempotencyKey, ApiJsonBody, ApiPageQuery, ApiProblems, ApiUuidPath,
  chatRequestDecisionBody, chatRequestPageSchema, chatRequestSchema, sendChatRequestBody,
} from './swagger.js';

@ApiTags('Messaging')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/chat-requests')
export class ChatRequestsController {
  constructor(@Inject(ChatRequestsService) private readonly chatRequests: ChatRequestsService) {}

  @Get()
  @ApiOperation({ operationId: 'listChatRequests', summary: "List the caller's incoming or outgoing chat requests" })
  @ApiEnumQuery('direction', chatRequestDirections, 'RECEIVED')
  @ApiEnumQuery('status', chatRequestStatuses)
  @ApiPageQuery()
  @ApiOkResponse({ description: 'Page of requests and their opening messages.', schema: chatRequestPageSchema })
  @ApiProblems(400, 403, 422)
  list(@Req() request: AuthenticatedRequest, @Query() query: ListChatRequestsQuery): Promise<ChatRequestPage> {
    return this.chatRequests.list(request.auth.userId, query);
  }

  @Post()
  @ApiOperation({ operationId: 'sendChatRequest', summary: 'Send the first message as a direct chat request' })
  @ApiIdempotencyKey()
  @ApiJsonBody(sendChatRequestBody)
  @ApiCreatedOrReplayed(chatRequestSchema, 'Chat request sent.', {
    Location: { description: 'Relative URL of the new chat request.', schema: { type: 'string', format: 'uri-reference' } },
  })
  @ApiProblems(400, 403, 404, 409, 422)
  async send(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: SendChatRequestDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ChatRequest> {
    const result = await this.chatRequests.send(request.auth.userId, key, body, hashJsonPayload(request.body));
    response.status(result.status);
    if (result.status === 201) response.setHeader('Location', `/v1/chat-requests/${result.body.id}`);
    return result.body;
  }

  @Get(':requestId')
  @ApiOperation({ operationId: 'getChatRequest', summary: 'View a direct chat request and its current state' })
  @ApiUuidPath('requestId')
  @ApiOkResponse({ description: 'Chat request.', schema: chatRequestSchema })
  @ApiProblems(400, 403, 404)
  get(@Req() request: AuthenticatedRequest, @Param('requestId', ParseUUIDPipe) requestId: string): Promise<ChatRequest> {
    return this.chatRequests.get(request.auth.userId, requestId);
  }

  @Patch(':requestId/read')
  @HttpCode(204)
  @ApiOperation({ operationId: 'markChatRequestRead', summary: 'Mark an incoming chat request as read' })
  @ApiUuidPath('requestId')
  @ApiNoContentResponse({ description: 'Read state updated.' })
  @ApiProblems(400, 403, 404)
  read(@Req() request: AuthenticatedRequest, @Param('requestId', ParseUUIDPipe) requestId: string) {
    return this.chatRequests.markRead(request.auth.userId, requestId);
  }

  @Post(':requestId/decision')
  @HttpCode(200)
  @ApiOperation({ operationId: 'decideChatRequest', summary: 'Accept, ignore or block a chat request' })
  @ApiUuidPath('requestId')
  @ApiJsonBody(chatRequestDecisionBody)
  @ApiOkResponse({
    description: 'Resolved request. Accepted requests include the direct conversation ID.',
    schema: chatRequestSchema,
  })
  @ApiProblems(400, 403, 404, 409, 422)
  decide(
    @Req() request: AuthenticatedRequest,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: ChatRequestDecisionDto,
  ): Promise<ChatRequest> {
    return this.chatRequests.decide(request.auth.userId, requestId, body.decision);
  }
}
