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
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { Category } from '../../generated/prisma/enums.js';
import { HasCodePointLength } from '../../http/code-point-length.js';
import { WeeklyCommitmentDto } from './update-recruitment-post.dto.js';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class CompetitionProposalDto {
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 160)
  title!: string;

  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 160)
  organizerName!: string;

  @IsEnum(Category)
  category!: Category;

  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 2048)
  officialUrl!: string;
}

class NewTeamDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  competitionId?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => CompetitionProposalDto)
  competitionProposal?: CompetitionProposalDto;

  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 100)
  name!: string;

  @IsInt()
  @Min(2)
  // Prisma stores the target size as PostgreSQL SMALLINT.
  @Max(32767)
  targetTeamSize!: number;
}

class RecruitmentPostInputDto {
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 80)
  role!: string;

  @IsInt()
  @Min(1)
  slotsTotal!: number;

  @Transform(trimString)
  @IsString()
  @HasCodePointLength(1, 3000)
  description!: string;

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
  requiredSkills!: string[];

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => WeeklyCommitmentDto)
  commitment!: WeeklyCommitmentDto;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(trimString)
  @IsString()
  @HasCodePointLength(0, 300)
  goal?: string | null;

  @Transform(trimString)
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/)
  closesAt!: string;
}

export class PublishRecruitmentPostDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  teamId?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => NewTeamDto)
  newTeam?: NewTeamDto;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => RecruitmentPostInputDto)
  post!: RecruitmentPostInputDto;
}
