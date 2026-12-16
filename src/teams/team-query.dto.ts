import { Allow, IsEnum, IsOptional, IsUUID } from 'class-validator';

import { PostStatus, TeamRole } from '../generated/prisma/enums.js';

class PageQueryDto {
  @Allow()
  cursor?: unknown;

  @Allow()
  limit?: unknown;
}

export class MyTeamsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  competitionId?: string;

  @IsOptional()
  @IsEnum(TeamRole)
  role?: TeamRole;
}

export class ManagedPostsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(PostStatus)
  status?: PostStatus;
}
