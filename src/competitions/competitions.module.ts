import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { AdminCompetitionsController } from './admin-competitions.controller.js';
import { CompetitionAdminGuard } from './competition-admin.guard.js';
import { CompetitionModerationService } from './competition-moderation.service.js';
import { CompetitionMergeService } from './competition-merge.service.js';
import { CompetitionReviewService } from './competition-review.service.js';
import { CompetitionsController } from './competitions.controller.js';
import { CompetitionsService } from './competitions.service.js';
import { CompetitionProposalsService } from './competition-proposals.service.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [CompetitionsController, AdminCompetitionsController],
  providers: [
    CompetitionsService,
    CompetitionProposalsService,
    CompetitionReviewService,
    CompetitionModerationService,
    CompetitionMergeService,
    CompetitionAdminGuard,
  ],
  exports: [CompetitionProposalsService],
})
export class CompetitionsModule {}
