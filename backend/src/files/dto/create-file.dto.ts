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

export class UploadUrlQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  filename: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  contentType?: string;

  @IsInt()
  @Min(1)
  size: number;
}

export class CreateFileDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  /** Key returned by GET /files/upload-url. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  storageKey?: string;

  /** External https link (only when no storageKey is given). */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(/^https:\/\//, { message: 'url must be an https link' })
  url?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  size?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  type?: string;

  @IsOptional()
  @IsInt()
  projectId?: number;

  /** Channel or DM the file is shared in; it then stays out of the workspace file list. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  channelId?: string;
}

export class UpdateFileDto {
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsInt()
  projectId?: number;
}
