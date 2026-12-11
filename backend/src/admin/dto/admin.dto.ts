import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ACCOUNT_STATUSES,
  PLATFORM_ROLES,
} from '../../users/dto/create-user.dto.js';

/** Tailwind gradient stops such as "from-indigo-600 via-purple-600 to-pink-500". */
export const GRADIENT_PATTERN = /^\s*((from|via|to)-[a-z]+-\d{2,3}\s*){1,3}$/;

export class AdminUpdateUserDto {
  @IsOptional()
  @IsIn(PLATFORM_ROLES)
  role?: (typeof PLATFORM_ROLES)[number];

  @IsOptional()
  @IsIn(ACCOUNT_STATUSES)
  status?: (typeof ACCOUNT_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;
}

export class AddThemeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsString()
  @Matches(GRADIENT_PATTERN, {
    message:
      'gradient must be Tailwind stops like "from-indigo-600 to-purple-800"',
  })
  gradient: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}

export class AddWallpaperDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  /** An https URL or a path served by the frontend (e.g. /calm_ocean_bg.jpg). */
  @IsString()
  @MaxLength(1000)
  @Matches(/^(https:\/\/|\/[A-Za-z0-9._\-/]+$)/, {
    message: 'image must be an https URL or a /path',
  })
  image: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  desc?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}

class TemplateColumnDto {
  @IsString()
  @MaxLength(50)
  id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(0)
  cards?: unknown[];
}

class TemplateConfigDto {
  @IsString()
  @MaxLength(255)
  boardName: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bgImage?: string;

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TemplateColumnDto)
  columns: TemplateColumnDto[];
}

export class AddTemplateDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsString()
  @MaxLength(60)
  category: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  icon?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  defaultTab?: string;

  @IsOptional()
  @IsString()
  @Matches(GRADIENT_PATTERN, {
    message:
      'bannerGradient must be Tailwind stops like "from-indigo-600 to-violet-800"',
  })
  bannerGradient?: string;

  @IsObject()
  @ValidateNested()
  @Type(() => TemplateConfigDto)
  templateConfig: TemplateConfigDto;
}

export class SystemSettingsDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  workspaceName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  logoInitial?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  defaultTimezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  defaultLanguage?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(250)
  maxUploadSizeMB?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Matches(/^\.?[a-z0-9]{1,10}$/i, {
    each: true,
    message: 'allowedExtensions must be file extensions like "pdf"',
  })
  allowedExtensions?: string[];
}
