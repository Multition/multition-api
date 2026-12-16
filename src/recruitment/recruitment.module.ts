import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { CompetitionsModule } from '../competitions/competitions.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { RecruitmentPostManagementService } from './recruitment-post-management.service.js';
import { RecruitmentPostsController } from './recruitment-posts.controller.js';
import { RecruitmentPostsService } from './recruitment-posts.service.js';
import { RecruitmentPostPublishingService } from './recruitment-post-publishing.service.js';

@Module({
  imports: [AuthModule, DatabaseModule, CompetitionsModule, IdempotencyModule],
  controllers: [RecruitmentPostsController],
  providers: [
    RecruitmentPostsService,
    RecruitmentPostManagementService,
    RecruitmentPostPublishingService,
  ],
})
export class RecruitmentModule {}
