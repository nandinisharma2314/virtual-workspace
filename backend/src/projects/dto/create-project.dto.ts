import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

export const PROJECT_STATUSES = [
  'active',
  'in_progress',
  'at_risk',
  'on_hold',
  'completed',
  'archived',
] as const;

export class CreateProjectDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  description?: string;

  @IsInt()
  @IsOptional()
  teamId?: number;

  @IsInt()
  @IsOptional()
  managerId?: number;

  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @IsOptional()
  assignedUserIds?: number[];

  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @IsOptional()
  memberIds?: number[];

  @IsIn(PROJECT_STATUSES)
  @IsOptional()
  status?: string;
}

export class AssignProjectMemberDto {
  @IsInt()
  userId!: number;

  @IsString()
  @IsOptional()
  @MaxLength(50)
  role?: string;
}
