import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsEnum,
  IsInt,
  IsObject,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { Category, EvidenceKind, ParticipationMode } from '../generated/prisma/enums.js';
import { HasCodePointLength } from '../http/code-point-length.js';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class ProfileAvailabilityDto {
  @IsEnum(ParticipationMode)
  mode!: ParticipationMode;

  @IsInt()
  @Min(0)
  @Max(168)
  minHoursPerWeek!: number;

  @IsInt()
  @Min(0)
  @Max(168)
  maxHoursPerWeek!: number;
}

class ProfileEvidenceDto {
  @IsEnum(EvidenceKind)
  kind!: EvidenceKind;

  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 100)
  label!: string;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(0, 500)
  description?: string | null;

  @Transform(trimString)
  @IsString()
  // Match the existing PostgreSQL VARCHAR limit without truncating user input.
  @HasCodePointLength(1, 2048)
  @Matches(/^https:\/\//)
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  url!: string;
}

export class ProfileInputDto {
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 80)
  displayName!: string;

  // Nullable fields remain required: only null skips their value validators.
  @ValidateIf((_object, value: unknown) => value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(0, 120)
  school!: string | null;

  @ValidateIf((_object, value: unknown) => value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(0, 500)
  bio!: string | null;

  @ValidateIf((_object, value: unknown) => value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 80)
  desiredRole!: string | null;

  @ValidateIf((_object, value: unknown) => value !== null)
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ProfileAvailabilityDto)
  availability!: ProfileAvailabilityDto | null;

  @ValidateIf((_object, value: unknown) => value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(0, 300)
  goal!: string | null;

  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((skill: unknown) => (typeof skill === 'string' ? skill.trim() : skill))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsString({ each: true })
  @HasCodePointLength(1, 48, { each: true })
  skills!: string[];

  @IsArray()
  @ArrayUnique()
  @IsEnum(Category, { each: true })
  interests!: Category[];

  @IsArray()
  @ArrayMaxSize(8)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ProfileEvidenceDto)
  evidence!: ProfileEvidenceDto[];
}
