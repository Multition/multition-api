import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { TeamMembershipService } from './team-membership.service.js';
import { TeamsController } from './teams.controller.js';
import { TeamsService } from './teams.service.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [TeamsController],
  providers: [TeamsService, TeamMembershipService],
})
export class TeamsModule {}
