import { Transform } from 'class-transformer';
import { Allow, IsEnum, IsString, IsUUID, ValidateIf } from 'class-validator';

import { ApplicationStatus } from '../generated/prisma/enums.js';
import { HasCodePointLength } from '../http/code-point-length.js';

export class SubmitApplicationDto {
  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @HasCodePointLength(0, 1000)
  message?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @IsUUID()
  cvId?: string | null;
}

export class ApplicationQueryDto {
  @Allow()
  cursor?: unknown;

  @Allow()
  limit?: unknown;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsEnum(ApplicationStatus)
  status?: ApplicationStatus;
}

export class ApplicationDecisionDto {
  @IsEnum({ ACCEPT: 'ACCEPT', REJECT: 'REJECT' })
  decision!: 'ACCEPT' | 'REJECT';
}
