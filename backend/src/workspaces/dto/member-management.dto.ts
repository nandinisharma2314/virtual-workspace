import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_DB_INT, Trim } from '../../common/validation.js';

export const MEMBER_STATUSES = ['active', 'suspended'] as const;

export class InviteMemberDto {
  @Trim()
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsInt()
  roleId: number;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  customRoleLabel?: string;
}

export class UpdateMemberDto {
  @IsInt()
  @IsOptional()
  roleId?: number;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  customRoleLabel?: string;

  @IsIn(MEMBER_STATUSES)
  @IsOptional()
  status?: (typeof MEMBER_STATUSES)[number];
}

export class AcceptInviteDto {
  @IsString()
  @IsNotEmpty()
  token: string;
}

export class TransferOwnershipDto {
  @IsInt()
  @Min(1)
  @Max(MAX_DB_INT)
  userId: number;
}
