import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsEnum,
  IsInt,
  IsISO8601,
  IsObject,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { ParticipationMode } from '../../generated/prisma/enums.js';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class WeeklyCommitmentDto {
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

export class UpdateRecruitmentPostDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  role?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  slotsTotal?: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(3000)
  description?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((skill: unknown) => (typeof skill === 'string' ? skill.trim() : skill))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(48, { each: true })
  requiredSkills?: string[];

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsDefined()
  @IsObject()
  @Type(() => WeeklyCommitmentDto)
  @ValidateNested()
  commitment?: WeeklyCommitmentDto;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  goal?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/)
  closesAt?: string;
}
