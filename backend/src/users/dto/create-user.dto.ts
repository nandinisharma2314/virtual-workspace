import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PASSWORD_MIN_LENGTH } from '../../auth/dto/reset-password.dto.js';
import { MaxBytes, PASSWORD_MAX_BYTES, Trim } from '../../common/validation.js';

export const PLATFORM_ROLES = ['Admin', 'Member'] as const;
export const ACCOUNT_STATUSES = ['Active', 'Suspended'] as const;

export class CreateUserDto {
  @Trim()
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  name: string;

  @Trim()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(255)
  email: string;

  /**
   * Required for password sign-up. Optional only for code sign-up
   * (emailVerificationToken present): the service rejects a passwordless
   * registration whose code token did not verify, so this stays safe.
   */
  @ValidateIf(
    (o: CreateUserDto) =>
      typeof o.password === 'string' && o.password.length > 0,
  )
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxBytes(PASSWORD_MAX_BYTES, {
    message: `password must be at most ${PASSWORD_MAX_BYTES} characters`,
  })
  password?: string;

  /** IANA time zone of the browser that signed up, e.g. "Asia/Kolkata". */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;

  /** Browser language, e.g. "en-US". */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @IsOptional()
  @IsString()
  inviteToken?: string;

  /**
   * One-time token proving ownership of `email`, obtained by verifying the 6-digit
   * pre-signup code (Slack's email-first sign-up). Optional for API compatibility;
   * the web flow always sends it for direct sign-ups.
   */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  emailVerificationToken?: string;

  /** Direct sign-up wizard: name the new workspace instead of the auto default. */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(255)
  workspaceName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  workspaceDescription?: string;

  /** Chosen @handle in the workspace created by this sign-up (direct path only). */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message:
      'workspaceUsername starts with a letter or number and may contain letters, numbers, periods, underscores, and hyphens',
  })
  workspaceUsername?: string;

  /** Wizard-chosen workspace URL slug (must be available; see workspaces service). */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, {
    message: 'workspaceSlug may only contain letters, numbers, and hyphens',
  })
  workspaceSlug?: string;
}

/** Platform-admin edits of another account. */
export class AdminUpdateUserDto {
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsIn(PLATFORM_ROLES)
  role?: (typeof PLATFORM_ROLES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @IsOptional()
  @IsIn(ACCOUNT_STATUSES)
  status?: (typeof ACCOUNT_STATUSES)[number];
}
