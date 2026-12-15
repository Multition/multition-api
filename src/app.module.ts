import { Module } from '@nestjs/common';

import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { ProfilesModule } from './profiles/profiles.module.js';

@Module({
  imports: [DatabaseModule, ProfilesModule],
  controllers: [HealthController],
})
export class AppModule {}
