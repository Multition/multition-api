import { Transform } from 'class-transformer';
import { Allow, IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

import { Category } from '../../generated/prisma/enums.js';

export class CompetitionQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsEnum(Category)
  category?: Category;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') {
      return true;
    }
    if (value === 'false') {
      return false;
    }
    return value;
  })
  @IsBoolean()
  featured: boolean = false;

  // The shared pager validates these so malformed cursors retain INVALID_CURSOR.
  @Allow()
  cursor?: unknown;

  @Allow()
  limit?: unknown;
}
