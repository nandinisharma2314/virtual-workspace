import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

export const SPRINT_STATUSES = ['planned', 'active', 'completed'] as const;

export class CreateSprintDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @IsIn(SPRINT_STATUSES)
  @IsOptional()
  status?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  goal?: string;

  @IsInt()
  @Min(0)
  @IsOptional()
  sprintNumber?: number;

  @IsInt()
  @IsOptional()
  projectId?: number;

  @ValidateIf((_, value) => value !== null)
  @IsDateString()
  @IsOptional()
  startDate?: string | null;

  @ValidateIf((_, value) => value !== null)
  @IsDateString()
  @IsOptional()
  endDate?: string | null;
}

export class StartSprintDto {
  @IsDateString()
  @IsOptional()
  startDate?: string;

  @IsDateString()
  @IsOptional()
  endDate?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  goal?: string;
}

export class CompleteSprintDto {
  @IsInt()
  @IsOptional()
  rolloverToSprintId?: number;
}

export class AssignSprintTasksDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  taskIds: number[];
}
