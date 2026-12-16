import { Module } from '@nestjs/common';

import { ApplicationsModule } from './applications/applications.module.js';
import { CompetitionsModule } from './competitions/competitions.module.js';
import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';
import { RecruitmentModule } from './recruitment/recruitment.module.js';
import { TeamsModule } from './teams/teams.module.js';

@Module({
  imports: [
    DatabaseModule,
    ProfilesModule,
    CompetitionsModule,
    RecruitmentModule,
    MessagingModule,
    NotificationsModule,
    TeamsModule,
    ApplicationsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
