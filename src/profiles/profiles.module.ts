import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { CvController } from './cv.controller.js';
import { CvService } from './cv.service.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

@Module({
  imports: [AuthModule, DatabaseModule, IdempotencyModule, StorageModule],
  controllers: [ProfilesController, CvController],
  providers: [ProfilesService, CvService],
})
export class ProfilesModule {}
