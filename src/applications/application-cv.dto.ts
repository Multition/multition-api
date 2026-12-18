import { IsDefined, IsUUID, ValidateIf } from 'class-validator';

export class ApplicationCvSharingDto {
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsDefined()
  @IsUUID()
  cvId!: string | null;
}
