import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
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

  /** Optional chosen URL slug; must be available (checked again on insert). */
  @IsString()
  @IsOptional()
  @Trim()
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, {
    message: 'slug may only contain letters, numbers, and hyphens',
  })
  slug?: string;

  /** The owner's own @handle in the new workspace (defaults to a generated one). */
  @IsString()
  @IsOptional()
  @Trim()
  @MaxLength(64)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message:
      'ownerUsername starts with a letter or number and may contain letters, numbers, periods, underscores, and hyphens',
  })
  ownerUsername?: string;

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

  /** Uploaded logo file in this workspace (served at the public logo route); null clears it. */
  @IsOptional()
  @IsInt()
  @Min(1)
  logoFileId?: number | null;
}
