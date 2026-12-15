import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { ChatRequestsController } from './chat-requests.controller.js';
import { ChatRequestsService } from './chat-requests.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';

@Module({
  imports: [AuthModule, DatabaseModule, IdempotencyModule],
  controllers: [ChatRequestsController, ConversationsController],
  providers: [ChatRequestsService, ConversationsService],
})
export class MessagingModule {}
