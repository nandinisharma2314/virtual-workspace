import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

export class LoginDto {
  @Trim()
  @IsNotEmpty()
  @IsEmail()
  email: string;

  @IsNotEmpty()
  @IsString()
  password: string;

  /** Workspace-specific sign-in (Slack's acme.slack.com page): land in this workspace. */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(255)
  @Matches(/^[a-z0-9-]+$/i, {
    message: 'workspaceSlug must be a workspace URL slug',
  })
  workspaceSlug?: string;
}
