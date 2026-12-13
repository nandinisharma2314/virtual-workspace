import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

/** Slack-style email-first entry: look up the workspaces/invites tied to an address. */
export class EmailLookupDto {
  @Trim()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(255)
  email: string;
}

/** Asks for a 6-digit pre-signup code to be emailed to this address. */
export class SendSignupCodeDto {
  @Trim()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(255)
  email: string;

  /** 'login' makes the emailed magic link sign an existing account straight in. */
  @IsOptional()
  @IsIn(['signup', 'login'])
  purpose?: 'signup' | 'login';
}

/** Passwordless sign-in: the emailed 6-digit code is the credential. */
export class LoginCodeDto {
  @Trim()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'code must be the 6-digit code from your email',
  })
  code: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(255)
  @Matches(/^[a-z0-9-]+$/i, {
    message: 'workspaceSlug must be a workspace URL slug',
  })
  workspaceSlug?: string;
}

/** Exchanges the emailed 6-digit code for a short-lived verification token. */
export class VerifySignupCodeDto {
  @Trim()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'code must be the 6-digit code from your email',
  })
  code: string;
}
