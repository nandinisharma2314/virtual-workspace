import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

export const RSVP_STATUSES = ['accepted', 'declined', 'tentative'] as const;

export class CreateMeetingDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  description?: string;

  /** ISO 8601 with a timezone offset or Z (e.g. new Date(localValue).toISOString()). */
  @IsISO8601()
  startTime: string;

  @IsISO8601()
  endTime: string;

  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @IsOptional()
  attendeeIds?: number[];

  @IsInt()
  @IsOptional()
  teamId?: number;
}

export class RsvpDto {
  @IsIn(RSVP_STATUSES)
  @IsOptional()
  status?: (typeof RSVP_STATUSES)[number];
}
