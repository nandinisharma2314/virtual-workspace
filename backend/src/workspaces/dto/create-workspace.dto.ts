import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

/** A logo is an https image URL or an uploaded image (data URL); '' removes it. */
const LOGO_PATTERN = /^$|^https:\/\/|^data:image\/(png|jpe?g|gif|webp);base64,/;

export class CreateWorkspaceDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  @Matches(LOGO_PATTERN, { message: 'logo must be an https URL or an image' })
  logo?: string;
}

export class UpdateWorkspaceDto {
  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  @Matches(LOGO_PATTERN, { message: 'logo must be an https URL or an image' })
  logo?: string;
}
