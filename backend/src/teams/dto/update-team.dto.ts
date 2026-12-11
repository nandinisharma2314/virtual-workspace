import { IsString, IsOptional, MaxLength } from 'class-validator';
import { Trim } from '../../common/validation.js';
import { TeamLeadershipDto } from './create-team.dto.js';

export class UpdateTeamDto extends TeamLeadershipDto {
  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  // An empty string clears the description.
  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;
}
