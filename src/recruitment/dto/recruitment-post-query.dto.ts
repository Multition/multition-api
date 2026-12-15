import { Transform } from 'class-transformer';
import { Allow, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class RecruitmentPostQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsUUID()
  competitionId?: string;

  // The shared pager preserves INVALID_CURSOR for malformed or mismatched cursors.
  @Allow()
  cursor?: unknown;

  @Allow()
  limit?: unknown;
}
