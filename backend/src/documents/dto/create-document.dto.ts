import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

// Markdown documents; 1 MB of text is far beyond normal use but keeps rows bounded.
const MAX_CONTENT_LENGTH = 1_000_000;

export class CreateDocumentDto {
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(MAX_CONTENT_LENGTH)
  content?: string;

  @IsInt()
  @IsOptional()
  projectId?: number;
}

export class UpdateDocumentDto {
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(MAX_CONTENT_LENGTH)
  content?: string;

  // null removes the document from its project
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  projectId?: number | null;

  /** `updatedAt` of the version the edit is based on, to detect conflicting edits. */
  @IsISO8601()
  @IsOptional()
  baseUpdatedAt?: string;
}
