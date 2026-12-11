import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'crypto';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service.js';
import { authSessions, users } from '../database/schema.js';
import { SESSION_ID_PATTERN } from './auth.guard.js';
import type { AuthenticatedUser } from './authenticated-request.js';
import { UsersService, normalizeEmail } from '../users/users.service.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { MailService } from '../mail/mail.service.js';
import { LoginDto } from './dto/login-dto.js';
import { CreateUserDto } from '../users/dto/create-user.dto.js';
import { UpdateProfileDto } from './dto/profile.dto.js';
import { PASSWORD_MIN_LENGTH } from './dto/reset-password.dto.js';

// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('not-a-real-password', 10);

/** Verification and email-change links stay valid this long. */
const EMAIL_LINK_LIFETIME_MS = 48 * 60 * 60 * 1000;

type UserRecord = NonNullable<Awaited<ReturnType<UsersService['findById']>>>;

/** Strips credentials, link tokens and sign-in counters before a user record leaves the API. */
const PRIVATE_USER_FIELDS = [
  'password',
  'resetPasswordToken',
  'resetPasswordExpires',
  'passwordChangedAt',
  'emailVerificationToken',
  'emailVerificationExpires',
  'failedLoginCount',
  'lockedUntil',
] as const;

function toSafeUser(user: UserRecord) {
  const safeUser: Partial<UserRecord> = { ...user };
  for (const field of PRIVATE_USER_FIELDS) delete safeUser[field];
  return {
    ...(safeUser as Omit<UserRecord, (typeof PRIVATE_USER_FIELDS)[number]>),
    emailVerified: !!user.emailVerifiedAt,
  };
}

function frontendUrl() {
  return process.env.FRONTEND_URL || 'http://localhost:3000';
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly workspacesService: WorkspacesService,
    private readonly mailService: MailService,
    private readonly dbService: DatabaseService,
  ) {}

  private async issueToken(userId: number, verifiedPassword?: string) {
    return this.dbService.db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (
        !user ||
        (user.status && user.status.toLowerCase() !== 'active') ||
        (verifiedPassword !== undefined && verifiedPassword !== user.password)
      ) {
        throw new UnauthorizedException();
      }
      await tx
        .delete(authSessions)
        .where(
          and(
            eq(authSessions.userId, userId),
            lte(authSessions.expiresAt, sql`now()`),
          ),
        );
      const sid = randomUUID();
      await tx
        .insert(authSessions)
        .values({ id: sid, userId, expiresAt: sql`now() + interval '1 day'` });
      return this.jwtService.signAsync({
        sub: user.id,
        sid,
        generation: 0,
        email: user.email,
        name: user.name,
        role: user.role,
      });
    });
  }

  private async getUserOrThrow(userId: number) {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return user;
  }

  /** Emails a link that confirms `email` (the account's own address, or a new one). */
  private async sendVerificationLink(
    userId: number,
    email: string,
    purpose: 'verify' | 'change',
  ) {
    const token = randomBytes(32).toString('hex');
    await this.usersService.saveEmailVerification(
      userId,
      token,
      new Date(Date.now() + EMAIL_LINK_LIFETIME_MS),
      purpose === 'change' ? normalizeEmail(email) : null,
    );
    const link = `${frontendUrl()}/verify-email?token=${token}`;
    try {
      await this.mailService.sendEmailVerification(email, link, purpose);
    } catch {
      console.error('Verification email could not be sent');
    }
  }

  async register(createUserDto: CreateUserDto) {
    // A bad invitation link is reported before an account is created for it.
    if (createUserDto.inviteToken) {
      await this.workspacesService.getUsableInvite(
        createUserDto.inviteToken,
        createUserDto.email,
      );
    }

    const user = await this.usersService.create(createUserDto);

    let activeWorkspaceId: number | null = null;
    let emailVerified = false;
    if (createUserDto.inviteToken) {
      // Accepting the emailed invitation also verifies the address.
      try {
        const acceptRes = await this.workspacesService.acceptInvite(
          createUserDto.inviteToken,
          user.id,
        );
        activeWorkspaceId = acceptRes.workspaceId;
        emailVerified = true;
      } catch (e) {
        // Revoked between the check above and now; the account itself is fine.
        console.error('Failed to accept invite token on register:', e);
      }
    }
    if (!emailVerified) {
      await this.sendVerificationLink(user.id, user.email, 'verify');
    }

    if (!activeWorkspaceId) {
      const userWorkspaces = await this.workspacesService.getUserWorkspaces(
        user.id,
      );
      if (userWorkspaces.length > 0) {
        activeWorkspaceId = userWorkspaces[0].id;
      }
    }

    return {
      user: { ...user, emailVerified },
      access_token: await this.issueToken(user.id),
      activeWorkspaceId,
    };
  }

  async login(loginDto: LoginDto) {
    const user = await this.usersService.findByEmail(loginDto.email);

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil(
        (user.lockedUntil.getTime() - Date.now()) / 60_000,
      );
      throw new HttpException(
        `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user?.password ?? DUMMY_PASSWORD_HASH,
    );
    // One message for both cases so the endpoint can't be used to discover registered emails.
    if (!user || !isPasswordValid) {
      if (user) await this.usersService.recordFailedLogin(user.id);
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.status && user.status.toLowerCase() !== 'active') {
      throw new ForbiddenException(
        'This account has been suspended. Contact your administrator.',
      );
    }
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.usersService.clearFailedLogins(user.id);
    }

    const userWorkspaces = await this.workspacesService.getUserWorkspaces(
      user.id,
    );
    const activeWorkspaceId =
      userWorkspaces.length > 0 ? userWorkspaces[0].id : null;

    return {
      user: toSafeUser(user),
      access_token: await this.issueToken(user.id, user.password),
      activeWorkspaceId,
    };
  }

  /** Only the newest bearer can renew. Earlier bearers retain their original access expiry. */
  async refreshSession(user: AuthenticatedUser) {
    return this.dbService.db.transaction(async (tx) => {
      const [session] = await tx
        .update(authSessions)
        .set({
          generation: sql`${authSessions.generation} + 1`,
          expiresAt: sql`now() + interval '1 day'`,
        })
        .where(
          and(
            eq(authSessions.id, user.sessionId),
            eq(authSessions.userId, user.sub),
            eq(authSessions.generation, user.sessionGeneration),
            gt(authSessions.expiresAt, sql`now()`),
          ),
        )
        .returning({ generation: authSessions.generation });
      if (!session)
        throw new ConflictException('Session was already renewed or ended');
      return {
        access_token: await this.jwtService.signAsync({
          sub: user.sub,
          sid: user.sessionId,
          generation: session.generation,
          email: user.email,
          name: user.name,
          role: user.role,
        }),
      };
    });
  }

  async logout(authorization: string | undefined) {
    const [type, token] = authorization?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) return;
    let payload: Record<string, unknown>;
    try {
      payload =
        await this.jwtService.verifyAsync<Record<string, unknown>>(token);
    } catch {
      return;
    }
    const { sub, sid } = payload;
    if (
      typeof sub !== 'number' ||
      !Number.isSafeInteger(sub) ||
      typeof sid !== 'string' ||
      !SESSION_ID_PATTERN.test(sid)
    )
      return;
    await this.dbService.db
      .delete(authSessions)
      .where(and(eq(authSessions.id, sid), eq(authSessions.userId, sub)));
  }

  async forgotPassword(email: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || (user.status && user.status.toLowerCase() !== 'active')) {
      return { message: 'Reset link sent' };
    }

    const token = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 3600000); // 1 hour

    const saved = await this.usersService.saveResetToken(
      user.id,
      token,
      expires,
    );
    if (!saved) return { message: 'Reset link sent' };

    const resetLink = `${frontendUrl()}/reset-password?token=${token}`;

    await this.mailService.sendPasswordReset(user.email, resetLink);

    return { message: 'Reset link sent' };
  }

  async resetPassword(token: string, newPassword: string) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      throw new BadRequestException('Reset token is required');
    }
    if (
      !newPassword ||
      typeof newPassword !== 'string' ||
      newPassword.length < PASSWORD_MIN_LENGTH
    ) {
      throw new BadRequestException(
        `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
      );
    }

    const user = await this.usersService.findByResetToken(token);

    if (!user || !user.resetPasswordToken) {
      throw new UnauthorizedException('Invalid or expired reset token');
    }

    if (!user.resetPasswordExpires || new Date() >= user.resetPasswordExpires) {
      throw new UnauthorizedException('Reset token has expired');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    // The link came by email, so the address is proven too.
    const changed = await this.usersService.updatePassword(
      user.id,
      hashedPassword,
      {
        emailProven: true,
        resetToken: token.trim(),
      },
    );
    if (!changed)
      throw new UnauthorizedException('Invalid or expired reset token');

    return { message: 'Password reset successfully' };
  }

  /** Follows a link from a verification or email-change email. */
  async verifyEmail(token: string) {
    const user = await this.usersService.findByVerificationToken(token);
    if (!user) {
      throw new BadRequestException(
        'This verification link is invalid or has already been used.',
      );
    }
    if (
      user.emailVerificationExpires &&
      new Date() > user.emailVerificationExpires
    ) {
      throw new BadRequestException(
        'This verification link has expired. Request a new one from Settings.',
      );
    }

    const newEmail = user.pendingEmail ?? undefined;
    const verified = await this.usersService.markEmailVerified(
      user.id,
      token,
      newEmail,
    );
    if (!verified) {
      throw new BadRequestException(
        'This verification link is invalid or has already been used.',
      );
    }
    return {
      message: newEmail
        ? 'Your sign-in email has been changed.'
        : 'Your email address is verified.',
      email: newEmail ?? user.email,
    };
  }

  async resendVerification(userId: number) {
    const user = await this.getUserOrThrow(userId);
    if (user.emailVerifiedAt) {
      return { message: 'Your email address is already verified.' };
    }
    await this.sendVerificationLink(user.id, user.email, 'verify');
    return { message: `We sent a new verification link to ${user.email}.` };
  }

  async getProfile(userId: number) {
    return toSafeUser(await this.getUserOrThrow(userId));
  }

  async updateProfile(userId: number, dto: UpdateProfileDto) {
    await this.getUserOrThrow(userId);
    await this.usersService.updateProfile(userId, dto);
    const updated = await this.getUserOrThrow(userId);
    return { message: 'Profile updated successfully', avatar: updated.avatar };
  }

  /**
   * Changing the sign-in email requires the current password and a confirmation from the new
   * address; the email changes only when that link is followed.
   */
  async changeEmail(userId: number, email: string, currentPassword: string) {
    const user = await this.getUserOrThrow(userId);
    if (!(await bcrypt.compare(currentPassword, user.password))) {
      throw new UnauthorizedException('Invalid current password');
    }
    const newEmail = normalizeEmail(email);
    if (newEmail === normalizeEmail(user.email)) {
      throw new BadRequestException('That is already your sign-in email');
    }
    const existing = await this.usersService.findByEmail(newEmail);
    if (existing && existing.id !== userId) {
      throw new ConflictException('Email already registered');
    }

    await this.sendVerificationLink(user.id, newEmail, 'change');
    try {
      await this.mailService.sendEmailChangeNotice(user.email, newEmail);
    } catch (mailErr) {
      console.error(
        `Failed to send email change notice to ${user.email}:`,
        mailErr,
      );
    }
    return {
      message: `We sent a confirmation link to ${newEmail}. Your sign-in email changes once you open it.`,
      pendingEmail: newEmail,
    };
  }

  async deleteAccount(userId: number) {
    await this.getUserOrThrow(userId);
    await this.usersService.deleteUser(userId);
    return { message: 'Account deleted successfully' };
  }

  /** Changing the password signs out other sessions; the caller gets a fresh token. */
  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.getUserOrThrow(userId);

    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      user.password,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid current password');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const updated = await this.usersService.updatePassword(
      user.id,
      hashedPassword,
      {
        expectedPasswordHash: user.password,
      },
    );
    if (!updated)
      throw new ConflictException('Password changed during this request');
    return {
      message: 'Password updated successfully',
      access_token: await this.issueToken(user.id, hashedPassword),
    };
  }
}
