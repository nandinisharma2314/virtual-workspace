import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PASSWORD_MIN_LENGTH } from './reset-password.dto.js';
import { MaxBytes, PASSWORD_MAX_BYTES, Trim } from '../../common/validation.js';

/** Fields a user may change on their own profile. Email and password have their own flows. */
export class UpdateProfileDto {
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  bio?: string;

  // A raster image data URL or an https URL; an empty string removes the avatar.
  @IsOptional()
  @IsString()
  @MaxLength(720_000)
  @Matches(/^$|^data:image\/(png|jpe?g|gif|webp);base64,|^https:\/\//, {
    message: 'avatar must be a PNG, JPEG, GIF or WebP image',
  })
  avatar?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  emailNotifications?: boolean;

  @IsOptional()
  @IsBoolean()
  pushNotifications?: boolean;

  @IsOptional()
  @IsBoolean()
  inAppNotifications?: boolean;
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxBytes(PASSWORD_MAX_BYTES, {
    message: `newPassword must be at most ${PASSWORD_MAX_BYTES} characters`,
  })
  newPassword: string;
}

export class ChangeEmailDto {
  @Trim()
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @IsNotEmpty()
  currentPassword: string;
}

export class VerifyEmailDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  token: string;

  @IsOptional()
  @IsBoolean()
  confirmChange?: boolean;
}
