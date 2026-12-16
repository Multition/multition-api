import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { Category, ParticipationMode } from '../../generated/prisma/enums.js';
import { HasCodePointLength } from '../../http/code-point-length.js';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CompetitionCorrectionsDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 160)
  title?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 160)
  organizerName?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsEnum(Category)
  category?: Category;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 2048)
  officialUrl?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(0, 3000)
  description?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 2048)
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  coverImageUrl?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 120)
  locationLabel?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @IsEnum(ParticipationMode)
  mode?: ParticipationMode | null;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(trimString)
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/)
  registrationDeadlineAt?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  @Max(32767)
  minTeamSize?: number | null;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  @Max(32767)
  maxTeamSize?: number | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  featured?: boolean;
}

export class CompetitionReviewDto {
  @IsIn(['VERIFY', 'UPDATE', 'MERGE', 'REJECT'])
  action!: 'VERIFY' | 'UPDATE' | 'MERGE' | 'REJECT';

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => CompetitionCorrectionsDto)
  changes?: CompetitionCorrectionsDto;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 500)
  reason?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  canonicalCompetitionId?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  closeConflictingTeams?: boolean;
}
