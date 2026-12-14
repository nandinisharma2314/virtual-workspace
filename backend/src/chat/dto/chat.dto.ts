import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

/** A channel name needs at least one letter or digit (in any script). */
const CHANNEL_NAME_PATTERN = /[\p{L}\p{N}]/u;
const CHANNEL_NAME_MESSAGE = 'Channel names need at least one letter or number';

export const MAX_MESSAGE_LENGTH = 10_000;

export class CreateChannelDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(CHANNEL_NAME_PATTERN, { message: CHANNEL_NAME_MESSAGE })
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  bgGradient?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsEmail({}, { each: true })
  memberEmails?: string[];
}

export class UpdateChannelDto {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  @Matches(CHANNEL_NAME_PATTERN, { message: CHANNEL_NAME_MESSAGE })
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  bgGradient?: string;
}

export class CreatePersonalGroupDto {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  participantIds: number[];
}

export class AddChannelMemberDto {
  @Trim()
  @IsEmail()
  email: string;

  @IsOptional()
  @IsBoolean()
  workspaceMembersOnly?: boolean;
}

export class EditMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_MESSAGE_LENGTH)
  content: string;
}

export class ReactionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  emoji: string;
}
