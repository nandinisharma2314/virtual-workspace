import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsInt,
  IsIn,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/validation.js';
import { TASK_STATUSES, normalizeTaskStatus } from '../../tasks/task-status.js';

export class CreateBoardDto {
  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  bgGradient?: string;

  @IsBoolean()
  @IsOptional()
  isPrivate?: boolean;

  @IsInt()
  @IsOptional()
  projectId?: number;

  /** Starting columns (e.g. from a template); the default four columns otherwise. */
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => BoardListSeedDto)
  @IsOptional()
  lists?: BoardListSeedDto[];
}

export class BoardListSeedDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  accent?: string;
}

export class UpdateBoardDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  bgGradient?: string;

  @IsBoolean()
  @IsOptional()
  isPrivate?: boolean;
}

export class CreateBoardListDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  accent?: string;

  @IsInt()
  @IsOptional()
  position?: number;
}

export class UpdateBoardListDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  accent?: string;

  @IsInt()
  @IsOptional()
  position?: number;
}

export class MoveCardDto {
  @IsInt()
  taskId: number;

  @IsInt()
  targetListId: number;

  @IsNumber()
  @IsOptional()
  newOrder?: number;

  @Transform(({ value }: { value: unknown }) =>
    value === undefined || value === null
      ? value
      : (normalizeTaskStatus(value) ?? value),
  )
  @IsIn(TASK_STATUSES)
  @IsOptional()
  status?: string;
}
