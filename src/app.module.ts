import { Module } from '@nestjs/common';

import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';

@Module({
  imports: [DatabaseModule, ProfilesModule, MessagingModule],
  controllers: [HealthController],
})
export class AppModule {}
