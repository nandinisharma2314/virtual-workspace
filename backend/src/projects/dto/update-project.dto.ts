import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../common/validation.js';
import { PROJECT_STATUSES } from './create-project.dto.js';

export class UpdateProjectDto {
  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  description?: string;

  // null removes the team
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  teamId?: number | null;

  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  managerId?: number | null;

  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @IsOptional()
  assignedUserIds?: number[];

  @IsIn(PROJECT_STATUSES)
  @IsOptional()
  status?: string;
}
