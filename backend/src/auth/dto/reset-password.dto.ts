import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  IsEmail,
} from 'class-validator';
import { MaxBytes, PASSWORD_MAX_BYTES, Trim } from '../../common/validation.js';

export const PASSWORD_MIN_LENGTH = 8;

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  token: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxBytes(PASSWORD_MAX_BYTES, {
    message: `password must be at most ${PASSWORD_MAX_BYTES} characters`,
  })
  password: string;
}

export class ForgotPasswordDto {
  @Trim()
  @IsEmail()
  @IsNotEmpty()
  email: string;

  /** Workspace the user started from; echoed into the reset link so the
   *  post-reset sign-in can land back in that workspace. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  workspaceSlug?: string;
}
