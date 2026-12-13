import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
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

  /** Optional: invitees can join without a role; the owner assigns custom roles later. */
  @IsOptional()
  @IsInt()
  @Min(1)
  roleId?: number;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  customRoleLabel?: string;
}

export class UpdateMemberDto {
  @IsInt()
  @IsOptional()
  roleId?: number | null;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  customRoleLabel?: string;

  @IsIn(MEMBER_STATUSES)
  @IsOptional()
  status?: (typeof MEMBER_STATUSES)[number];
}

/** A signed-out visitor asks to join a workspace by its URL slug. */
export class RequestJoinDto {
  @Trim()
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(255)
  email: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500)
  message?: string;
}

/** The caller's own per-workspace handle (@name). */
export class UpdateUsernameDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message:
      'usernames start with a letter or number and may contain letters, numbers, periods, underscores, and hyphens',
  })
  username: string;
}

/** Approving a join request optionally carries the role to invite them with. */
export class DecideJoinRequestDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  roleId?: number;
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
