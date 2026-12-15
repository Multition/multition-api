import { Module } from '@nestjs/common';

import { CompetitionsModule } from './competitions/competitions.module.js';
import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { ProfilesModule } from './profiles/profiles.module.js';

@Module({
  imports: [DatabaseModule, ProfilesModule, CompetitionsModule],
  controllers: [HealthController],
})
export class AppModule {}
