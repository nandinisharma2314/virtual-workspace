import {
  IsString,
  IsOptional,
  IsInt,
  IsNotEmpty,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../common/validation.js';

export class CreateTeamDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsInt()
  @IsOptional()
  leadId?: number;

  @IsInt()
  @IsOptional()
  managerId?: number;
}

export class TeamMemberDto {
  @IsInt()
  userId!: number;

  @IsString()
  @IsOptional()
  @MaxLength(50)
  role?: string;
}

// Shared by UpdateTeamDto: null clears the lead or manager.
export class TeamLeadershipDto {
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  leadId?: number | null;

  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @IsOptional()
  managerId?: number | null;
}
