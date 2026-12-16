import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { ApplicationSubmissionService } from './application-submission.service.js';
import { ApplicationResolutionService } from './application-resolution.service.js';
import { ApplicationsController } from './applications.controller.js';
import { ApplicationsService } from './applications.service.js';

@Module({
  imports: [AuthModule, DatabaseModule, IdempotencyModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService, ApplicationSubmissionService, ApplicationResolutionService],
})
export class ApplicationsModule {}
