import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { CompetitionsController } from './competitions.controller.js';
import { CompetitionsService } from './competitions.service.js';
import { CompetitionProposalsService } from './competition-proposals.service.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [CompetitionsController],
  providers: [CompetitionsService, CompetitionProposalsService],
  exports: [CompetitionProposalsService],
})
export class CompetitionsModule {}
