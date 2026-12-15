import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { ChatRequestsController } from './chat-requests.controller.js';
import { ChatRequestsService } from './chat-requests.service.js';

@Module({
  imports: [AuthModule, DatabaseModule, IdempotencyModule],
  controllers: [ChatRequestsController],
  providers: [ChatRequestsService],
})
export class MessagingModule {}
