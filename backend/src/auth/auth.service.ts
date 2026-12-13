import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'crypto';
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

/** Slack-style pre-signup code: 6 digits, emailed before an account exists. */
const SIGNUP_CODE_LIFETIME_MS = 15 * 60 * 1000;
const SIGNUP_TOKEN_LIFETIME_MS = 60 * 60 * 1000;
const SIGNUP_CODE_MAX_ATTEMPTS = 5;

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
    previous?: UserRecord,
  ) {
    const token = randomBytes(32).toString('hex');
    const previousLink = {
      emailVerificationToken: previous?.emailVerificationToken ?? null,
      emailVerificationExpires: previous?.emailVerificationExpires ?? null,
      pendingEmail: previous?.pendingEmail ?? null,
    };
    const saved = await this.usersService.replaceEmailVerification(
      userId,
      previousLink.emailVerificationToken,
      {
        emailVerificationToken: token,
        emailVerificationExpires: new Date(Date.now() + EMAIL_LINK_LIFETIME_MS),
        pendingEmail: purpose === 'change' ? normalizeEmail(email) : null,
      },
      purpose === 'verify',
    );
    if (!saved) return 'skipped';
    const link = `${frontendUrl()}/verify-email?token=${token}`;
    try {
      const delivery = await this.mailService.sendEmailVerification(
        email,
        link,
        purpose,
      );
      if (
        delivery.success &&
        !(delivery.devMode && process.env.NODE_ENV === 'production')
      ) {
        return 'sent';
      }
    } catch {
      console.error('Verification email could not be sent');
    }
    await this.usersService
      .replaceEmailVerification(userId, token, previousLink)
      .catch(() =>
        console.error('Previous verification link could not be restored'),
      );
    return 'failed';
  }

  /**
   * Slack's email-first directory: given an address, where does this person belong?
   * Used by the pre-sign-in "find your workspaces" page and after code verification.
   */
  async lookupEmail(rawEmail: string) {
    const email = normalizeEmail(rawEmail);
    const directory = await this.workspacesService.findDirectoryForEmail(email);
    return { email, ...directory };
  }

  /** Emails a 6-digit code (plus a magic continue-link) to prove ownership of the inbox. */
  async sendSignupCode(
    rawEmail: string,
    purpose: 'signup' | 'login' = 'signup',
  ) {
    const email = normalizeEmail(rawEmail);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.usersService.saveSignupCode(
      email,
      code,
      new Date(Date.now() + SIGNUP_CODE_LIFETIME_MS),
    );
    const intent = purpose === 'login' ? '&intent=login' : '';
    const continueLink = `${frontendUrl()}/get-started?email=${encodeURIComponent(email)}&code=${code}${intent}`;
    try {
      await this.mailService.sendSignupCode(email, code, continueLink);
    } catch {
      console.error('Sign-up code email could not be sent');
    }
    // Same answer whether or not an account exists; existence is revealed only
    // after the code proves the caller can read this inbox.
    return {
      message: `We sent a 6-digit code to ${email}. Enter it to continue.`,
      expiresInMinutes: SIGNUP_CODE_LIFETIME_MS / 60_000,
    };
  }

  /** Validates a 6-digit code (expiry, attempt limit, constant-time hash compare). */
  private async checkSignupCode(email: string, code: string) {
    const row = await this.usersService.findSignupVerification(email);
    if (
      !row?.codeHash ||
      !row.expiresAt ||
      new Date() >= new Date(row.expiresAt)
    ) {
      throw new BadRequestException(
        'This code has expired. Request a new code to continue.',
      );
    }
    if (row.attempts >= SIGNUP_CODE_MAX_ATTEMPTS) {
      throw new BadRequestException(
        'Too many incorrect codes. Request a new code to continue.',
      );
    }

    const candidate = Buffer.from(
      this.usersService.hashSignupCode(email, code),
    );
    const stored = Buffer.from(row.codeHash);
    const matches =
      candidate.length === stored.length && timingSafeEqual(candidate, stored);
    if (!matches) {
      const attempts = await this.usersService.recordFailedSignupCode(email);
      if (attempts !== null && attempts >= SIGNUP_CODE_MAX_ATTEMPTS) {
        throw new UnauthorizedException(
          'Too many incorrect codes. Request a new code to continue.',
        );
      }
      const remaining =
        attempts !== null
          ? SIGNUP_CODE_MAX_ATTEMPTS - attempts
          : SIGNUP_CODE_MAX_ATTEMPTS - 1;
      throw new UnauthorizedException(
        `That code isn\u2019t right. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining \u2014 check the email and try again.`,
      );
    }
  }

  /**
   * Exchanges a correct code for a one-time verification token for registration, and
   * returns the email directory so the UI can route existing users to sign-in.
   */
  async verifySignupCode(rawEmail: string, code: string) {
    const email = normalizeEmail(rawEmail);
    await this.checkSignupCode(email, code);

    const verificationToken = randomBytes(32).toString('hex');
    const verificationExpiresAt = new Date(
      Date.now() + SIGNUP_TOKEN_LIFETIME_MS,
    );
    const saved = await this.usersService.saveSignupVerificationToken(
      email,
      verificationToken,
      verificationExpiresAt,
    );
    if (!saved) {
      throw new BadRequestException(
        'This code has expired. Request a new code to continue.',
      );
    }

    return {
      ...(await this.lookupEmail(email)),
      verificationToken,
      verificationExpiresAt,
    };
  }

  async register(createUserDto: CreateUserDto) {
    // A bad invitation link is reported before an account is created for it.
    if (createUserDto.inviteToken) {
      await this.workspacesService.getUsableInvite(
        createUserDto.inviteToken,
        createUserDto.email,
      );
    }

    // Direct sign-ups from the web flow must prove the inbox first (Slack-style code).
    // Checked (and consumed) before creation so a bad token never creates an account.
    // Invited sign-ups may also prove the inbox with a code instead of choosing a
    // password; the invite check above still runs first.
    let verifiedByCode = false;
    if (createUserDto.emailVerificationToken) {
      verifiedByCode = await this.usersService.consumeSignupVerificationToken(
        createUserDto.email,
        createUserDto.emailVerificationToken,
      );
      if (!verifiedByCode) {
        throw new BadRequestException(
          'Your email verification code has expired. Start again with your work email.',
        );
      }
    }
    if (!createUserDto.password && !verifiedByCode) {
      throw new BadRequestException(
        'Please create a password, or sign up with an emailed code instead.',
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
    if (verifiedByCode) {
      await this.usersService.markEmailVerifiedAt(user.id);
      emailVerified = true;
    }
    if (!emailVerified) {
      await this.sendVerificationLink(user.id, user.email, 'verify');
    }

    // Direct sign-up wizard: the user named their workspace up front instead of
    // receiving the auto-created "<name>'s Workspace".
    let namedWorkspaceCreated = false;
    if (!activeWorkspaceId && createUserDto.workspaceName?.trim()) {
      try {
        const created = await this.workspacesService.createWorkspace(user.id, {
          name: createUserDto.workspaceName.trim(),
          description: createUserDto.workspaceDescription?.trim() || undefined,
          slug: createUserDto.workspaceSlug?.trim().toLowerCase() || undefined,
          ownerUsername:
            createUserDto.workspaceUsername?.trim().toLowerCase() || undefined,
        });
        activeWorkspaceId = created.id;
        namedWorkspaceCreated = true;
      } catch (e) {
        console.error('Failed to create named workspace on register:', e);
      }
    }

    if (!activeWorkspaceId) {
      const userWorkspaces = await this.workspacesService.getUserWorkspaces(
        user.id,
      );
      if (userWorkspaces.length > 0) {
        activeWorkspaceId = userWorkspaces[0].id;
      }
    }

    // Skipped naming (auto default workspace): still honour the chosen @handle.
    if (
      !namedWorkspaceCreated &&
      activeWorkspaceId &&
      createUserDto.workspaceUsername?.trim()
    ) {
      try {
        await this.workspacesService.updateMyUsername(
          activeWorkspaceId,
          user.id,
          createUserDto.workspaceUsername,
        );
      } catch (e) {
        console.error('Failed to set chosen username on register:', e);
      }
    }

    // Include the workspace list (with @username) like startSession does, so
    // the client can greet the new member by handle without a second round-trip.
    let sessionWorkspaces: Awaited<
      ReturnType<WorkspacesService['getUserWorkspaces']>
    > = [];
    try {
      sessionWorkspaces =
        (await this.workspacesService.getUserWorkspaces(user.id)) ?? [];
    } catch {
      sessionWorkspaces = [];
    }

    return {
      user: { ...user, emailVerified },
      access_token: await this.issueToken(user.id),
      activeWorkspaceId,
      workspaces: sessionWorkspaces.map((w) => ({
        id: w.id,
        name: w.name,
        slug: w.slug,
        logo: w.logo,
        logoFileId: w.logoFileId,
        username: w.currentMember?.username ?? null,
      })),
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

    return this.startSession(user, loginDto.workspaceSlug);
  }

  /**
   * Passwordless sign-in (Slack's email-code login): the 6-digit emailed code *is*
   * the credential. Account existence is checked first so a code sent to an address
   * without an account fails helpfully instead of burning attempts; the code is
   * consumed only on success.
   */
  async loginWithCode(emailRaw: string, code: string, workspaceSlug?: string) {
    const email = normalizeEmail(emailRaw);
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      throw new BadRequestException(
        'We couldn\u2019t find an account for this email. Create an account to continue.',
      );
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil(
        (user.lockedUntil.getTime() - Date.now()) / 60_000,
      );
      throw new HttpException(
        `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (user.status && user.status.toLowerCase() !== 'active') {
      throw new ForbiddenException(
        'This account has been suspended. Contact your administrator.',
      );
    }

    await this.checkSignupCode(email, code);
    // Validate the workspace choice before consuming the code, so picking the
    // wrong workspace doesn't burn a valid code.
    if (workspaceSlug) {
      const mine = await this.workspacesService.getUserWorkspaces(user.id);
      if (
        !mine.some(
          (w) => w.slug.toLowerCase() === workspaceSlug.trim().toLowerCase(),
        )
      ) {
        throw new ForbiddenException(
          'You are not a member of this workspace. Sign in with the email you joined with, or ask a workspace admin for an invitation.',
        );
      }
    }
    await this.usersService.clearSignupCode(email);
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.usersService.clearFailedLogins(user.id);
    }
    return this.startSession(user, workspaceSlug);
  }

  /** Shared sign-in tail: resolve the active workspace and issue the session token. */
  private async startSession(
    user: Awaited<ReturnType<UsersService['findByEmail']>> & object,
    workspaceSlug?: string,
  ) {
    const userWorkspaces = await this.workspacesService.getUserWorkspaces(
      user.id,
    );
    let activeWorkspaceId =
      userWorkspaces.length > 0 ? userWorkspaces[0].id : null;

    // Workspace-specific sign-in (Slack's acme.slack.com page): the caller picked a
    // workspace up front, so landing anywhere else would be wrong — and landing in a
    // workspace they don't belong to must fail rather than silently redirect.
    if (workspaceSlug) {
      const wanted = workspaceSlug.trim().toLowerCase();
      const match = userWorkspaces.find((w) => w.slug.toLowerCase() === wanted);
      if (!match) {
        throw new ForbiddenException(
          'You are not a member of this workspace. Sign in with the email you joined with, or ask a workspace admin for an invitation.',
        );
      }
      activeWorkspaceId = match.id;
    }

    return {
      user: toSafeUser(user),
      access_token: await this.issueToken(user.id, user.password),
      activeWorkspaceId,
      workspaces: userWorkspaces.map((w) => ({
        id: w.id,
        name: w.name,
        slug: w.slug,
        logo: w.logo,
        logoFileId: w.logoFileId,
        username: w.currentMember?.username ?? null,
      })),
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

  async forgotPassword(email: string, workspaceSlug?: string) {
    // Identical shape on every path (including "no such account") so the
    // response never reveals whether an address is registered.
    const reply = { message: 'Reset link sent', expiresInMinutes: 60 };
    const user = await this.usersService.findByEmail(email);
    if (!user || (user.status && user.status.toLowerCase() !== 'active')) {
      return reply;
    }

    const token = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 3600000); // 1 hour

    const saved = await this.usersService.saveResetToken(
      user.id,
      token,
      expires,
    );
    if (!saved) return reply;

    // Carry the address (and originating workspace, when known) so the reset
    // page can prefill recovery and land back in that workspace after sign-in.
    const slug = workspaceSlug?.trim().toLowerCase();
    const resetLink = `${frontendUrl()}/reset-password?token=${token}&email=${encodeURIComponent(user.email)}${slug ? `&workspace=${encodeURIComponent(slug)}` : ''}`;

    await this.mailService.sendPasswordReset(user.email, resetLink);

    return reply;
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

    if (await bcrypt.compare(newPassword, user.password)) {
      throw new BadRequestException(
        'Your new password must be different from your current password.',
      );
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
  async verifyEmail(token: string, confirmChange = false) {
    const user = await this.usersService.findByVerificationToken(token);
    const invalidLink = () =>
      new BadRequestException({
        code: 'INVALID_VERIFICATION_LINK',
        message: 'This verification link is invalid or has already been used.',
      });
    if (!user) {
      throw invalidLink();
    }
    const newEmail = user.pendingEmail ?? undefined;
    if (
      user.emailVerificationExpires &&
      new Date() > user.emailVerificationExpires
    ) {
      throw new BadRequestException({
        code: newEmail
          ? 'EXPIRED_EMAIL_CHANGE_LINK'
          : 'EXPIRED_VERIFICATION_LINK',
        message: newEmail
          ? 'This email change link has expired. Restart the change in Account Settings.'
          : 'This verification link has expired. Request a new one.',
      });
    }

    if (newEmail && !confirmChange) {
      return { state: 'confirm-change', email: newEmail };
    }
    const verified = await this.usersService.markEmailVerified(
      user.id,
      token,
      newEmail,
    );
    if (!verified) {
      throw invalidLink();
    }
    return {
      state: newEmail ? 'changed' : 'verified',
      message: newEmail
        ? 'Your sign-in email has been changed.'
        : 'Your email address is verified.',
      email: newEmail ?? user.email,
    };
  }

  async resendVerification(userId: number) {
    const user = await this.getUserOrThrow(userId);
    if (user.pendingEmail) {
      throw new ConflictException(
        'An email change is pending. Open Account Settings to review it.',
      );
    }
    if (user.emailVerifiedAt) {
      return { message: 'Your email address is already verified.' };
    }
    const delivery = await this.sendVerificationLink(
      user.id,
      user.email,
      'verify',
      user,
    );
    if (delivery === 'skipped') {
      throw new ConflictException(
        'Your verification status changed. Open Account Settings to review it.',
      );
    }
    if (delivery === 'failed') {
      throw new ServiceUnavailableException(
        'The verification email could not be sent. Try again later.',
      );
    }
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
   * address; the email changes once the recipient confirms it.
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

    const delivery = await this.sendVerificationLink(
      user.id,
      newEmail,
      'change',
      user,
    );
    if (delivery === 'skipped') {
      throw new ConflictException(
        'Your email change request was updated. Open Account Settings to try again.',
      );
    }
    if (delivery === 'failed') {
      throw new ServiceUnavailableException(
        'The email change link could not be sent. Try again later.',
      );
    }
    try {
      await this.mailService.sendEmailChangeNotice(user.email, newEmail);
    } catch (mailErr) {
      console.error(
        `Failed to send email change notice to ${user.email}:`,
        mailErr,
      );
    }
    return {
      message: `We sent a confirmation link to ${newEmail}. Open it and confirm the change to use that address to sign in.`,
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
