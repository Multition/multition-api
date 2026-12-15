import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database.module.js';
import { RecruitmentPostsController } from './recruitment-posts.controller.js';
import { RecruitmentPostsService } from './recruitment-posts.service.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [RecruitmentPostsController],
  providers: [RecruitmentPostsService],
})
export class RecruitmentModule {}
