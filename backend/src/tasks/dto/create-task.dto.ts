import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsString,
  IsOptional,
  IsNotEmpty,
  IsNumber,
  IsInt,
  IsDateString,
  IsIn,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../common/validation.js';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from '../task-status.js';

export const ISSUE_TYPES = ['task', 'story', 'bug', 'epic'] as const;

/** Accepts legacy spellings ("completed", "in-progress") and stores the canonical status. */
const ToTaskStatus = () =>
  Transform(({ value }: { value: unknown }) =>
    value === undefined || value === null
      ? value
      : (normalizeTaskStatus(value) ?? value),
  );

export class CreateTaskDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @IsString()
  @IsOptional()
  @MaxLength(20000)
  description?: string;

  @ToTaskStatus()
  @IsIn(TASK_STATUSES)
  @IsOptional()
  status?: string;

  @Transform(({ value }: { value: unknown }) => normalizeTaskPriority(value))
  @IsIn(TASK_PRIORITIES)
  @IsOptional()
  priority?: string;

  @IsInt()
  @IsOptional()
  projectId?: number;

  @IsString()
  @IsOptional()
  channelId?: string;

  @IsInt()
  @IsOptional()
  sprintId?: number;

  // null clears the assignee
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  assigneeId?: number | null;

  // null clears the team
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  teamId?: number | null;

  @IsInt()
  @IsOptional()
  boardId?: number;

  @IsInt()
  @IsOptional()
  boardListId?: number;

  @IsNumber()
  @Min(-1e12)
  @Max(1e12)
  @IsOptional()
  order?: number;

  @IsNumber()
  @Min(0)
  @Max(10_000)
  @IsOptional()
  estimatedHours?: number;

  @IsNumber()
  @Min(0)
  @Max(1_000)
  @IsOptional()
  storyPoints?: number;

  @IsIn(ISSUE_TYPES)
  @IsOptional()
  issueType?: string;

  @IsBoolean()
  @IsOptional()
  isCommon?: boolean;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  coverColor?: string;

  // null clears the due date
  @ValidateIf((_, value) => value !== null)
  @IsDateString()
  @IsOptional()
  dueDate?: string | null;
}

export class ChecklistDto {
  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;
}

export class ChecklistItemDto {
  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(500)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  content?: string;
}

export class ToggleChecklistItemDto {
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  isCompleted: boolean;
}

export class TaskCommentDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  content: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  mentionedUserIds?: number[];
}
