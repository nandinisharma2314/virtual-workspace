import { postgresCode } from '../common/database-exception.filter.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';

import { DatabaseService } from '../database/database.service.js';
import {
  users,
  notifications,
  settings,
  reports,
  meetings,
  meetingAttendees,
  documents,
  files,
  messages,
  tasks,
  taskComments,
  taskActivities,
  timeLogs,
  channelMembers,
  channels,
  boards,
  boardMembers,
  projects,
  projectMembers,
  teams,
  teamMembers,
  workspaceMembers,
  workspaceInvites,
  userAvatars,
  signupEmailVerifications,
} from '../database/schema.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { StorageService } from '../storage/storage.service.js';
import { RealtimeService } from '../common/realtime.js';
import { CreateUserDto } from './dto/create-user.dto.js';

// Namespace for pg_advisory_xact_lock while deciding whether a signup is the first account.
const FIRST_USER_LOCK = 41_002;
const IS_ACTIVE_ACCOUNT = sql`lower(coalesce(nullif(${users.status}, ''), 'active')) = 'active'`;

/** Failed sign-ins in a row before the account is locked for LOCKOUT_MINUTES. */
export const MAX_FAILED_LOGINS = 10;
export const LOCKOUT_MINUTES = 15;

/** Profile photos are resized in the browser; anything bigger than this is refused. */
const MAX_AVATAR_BYTES = 512 * 1024;
const AVATAR_DATA_URL =
  /^data:(image\/(?:png|jpe?g|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/;

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export interface ProfileFields {
  name?: string;
  bio?: string | null;
  avatar?: string | null;
  language?: string;
  timezone?: string;
  emailNotifications?: boolean;
  pushNotifications?: boolean;
  inAppNotifications?: boolean;
  department?: string;
  role?: string;
  status?: string;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly workspacesService: WorkspacesService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
  ) {}

  async findAll() {
    return this.database.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        department: users.department,
        status: users.status,
        avatar: users.avatar,
      })
      .from(users);
  }

  async create(createUserDto: CreateUserDto) {
    const { name, password, department, timezone, language } = createUserDto;
    const email = normalizeEmail(createUserDto.email);

    if (await this.findByEmail(email)) {
      throw new ConflictException('Email already registered');
    }

    // Hash password before storing it. Code-verified sign-ups may omit the
    // password (the emailed code is their credential); give them an unguessable
    // placeholder that no submitted password can match.
    const hashedPassword = await bcrypt.hash(
      password || randomBytes(32).toString('hex'),
      10,
    );

    try {
      return await this.database.db.transaction(async (tx) => {
        // The very first account becomes the platform admin; the lock stops two
        // simultaneous first signups from both getting it.
        await tx.execute(
          sql`select pg_advisory_xact_lock(${FIRST_USER_LOCK}, 0)`,
        );
        const [existingUser] = await tx
          .select({ id: users.id })
          .from(users)
          .limit(1);
        const isFirstUser = !existingUser;

        const [newUser] = await tx
          .insert(users)
          .values({
            name: name.trim(),
            email,
            password: hashedPassword,
            role: isFirstUser ? 'Admin' : 'Member',
            status: 'Active',
            workspaceSetupDeferred:
              createUserDto.deferWorkspaceCreation ?? false,
            ...(department ? { department } : {}),
            ...(timezone ? { timezone } : {}),
            ...(language ? { language } : {}),
          })
          .returning({
            id: users.id,
            name: users.name,
            email: users.email,
            role: users.role,
            department: users.department,
            status: users.status,
            avatar: users.avatar,
            emailVerifiedAt: users.emailVerifiedAt,
            createdAt: users.createdAt,
          });
        return newUser;
      });
    } catch (err) {
      // 23505 = unique_violation (a concurrent signup with the same email)
      if (postgresCode(err) === '23505') {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
  }

  /** Case-insensitive lookup, so Foo@x.com and foo@x.com are the same account. */
  async findByEmail(email: string) {
    const [user] = await this.database.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${normalizeEmail(email)}`)
      .limit(1);
    return user;
  }

  async findById(id: number) {
    const [user] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return user;
  }

  async saveResetToken(userId: number, token: string, expires: Date) {
    const [updated] = await this.database.db
      .update(users)
      .set({
        resetPasswordToken: token,
        resetPasswordExpires: expires,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, userId), IS_ACTIVE_ACCOUNT))
      .returning({ id: users.id });
    return Boolean(updated);
  }

  async findByResetToken(token: string) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      return undefined;
    }
    const [user] = await this.database.db
      .select()
      .from(users)
      .where(and(eq(users.resetPasswordToken, token.trim()), IS_ACTIVE_ACCOUNT))
      .limit(1);
    return user;
  }

  /**
   * Stores a new password hash and invalidates every session issued before now, including
   * open live-chat connections. `emailProven` is set when the change came through an emailed
   * link, which proves the user can read that inbox.
   */
  async updatePassword(
    userId: number,
    hashedPassword: string,
    options: {
      emailProven?: boolean;
      resetToken?: string;
      expectedPasswordHash?: string;
    } = {},
  ) {
    const now = new Date();
    const [updated] = await this.database.db
      .update(users)
      .set({
        password: hashedPassword,
        resetPasswordToken: null,
        resetPasswordExpires: null,
        passwordChangedAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
        ...(options.emailProven
          ? { emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` }
          : {}),
        updatedAt: now,
      })
      .where(
        and(
          eq(users.id, userId),
          options.expectedPasswordHash === undefined
            ? undefined
            : eq(users.password, options.expectedPasswordHash),
          options.resetToken
            ? and(
                eq(users.resetPasswordToken, options.resetToken),
                IS_ACTIVE_ACCOUNT,
                sql`${users.resetPasswordExpires} > clock_timestamp()`,
              )
            : undefined,
        ),
      )
      .returning({ id: users.id });
    if (updated) this.realtime.disconnectUser(userId);
    return Boolean(updated);
  }

  /** Counts a failed sign-in; too many in a row locks the account for a while. */
  async recordFailedLogin(userId: number) {
    const [row] = await this.database.db
      .update(users)
      .set({ failedLoginCount: sql`${users.failedLoginCount} + 1` })
      .where(eq(users.id, userId))
      .returning({ count: users.failedLoginCount });
    if (row && row.count >= MAX_FAILED_LOGINS) {
      await this.database.db
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000),
        })
        .where(eq(users.id, userId));
    }
  }

  async clearFailedLogins(userId: number) {
    await this.database.db
      .update(users)
      .set({ failedLoginCount: 0, lockedUntil: null })
      .where(eq(users.id, userId));
  }

  /** Replaces the expected link without overwriting a concurrent verification or email change. */
  async replaceEmailVerification(
    userId: number,
    expectedToken: string | null,
    verification: Pick<
      typeof users.$inferSelect,
      'emailVerificationToken' | 'emailVerificationExpires' | 'pendingEmail'
    >,
    requireUnverified = false,
  ) {
    const [saved] = await this.database.db
      .update(users)
      .set({
        ...verification,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(users.id, userId),
          sql`${users.emailVerificationToken} is not distinct from ${expectedToken}`,
          requireUnverified
            ? and(isNull(users.emailVerifiedAt), isNull(users.pendingEmail))
            : undefined,
        ),
      )
      .returning({ id: users.id });
    return Boolean(saved);
  }

  async findByVerificationToken(token: string) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      return undefined;
    }
    const [user] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.emailVerificationToken, token.trim()))
      .limit(1);
    return user;
  }

  /** Marks the address as verified (switching to `newEmail` first when given). */
  async markEmailVerified(userId: number, token: string, newEmail?: string) {
    const update: Partial<typeof users.$inferInsert> = {
      emailVerifiedAt: new Date(),
      emailVerificationToken: null,
      emailVerificationExpires: null,
      pendingEmail: null,
      updatedAt: new Date(),
    };
    if (newEmail) {
      const normalized = normalizeEmail(newEmail);
      const existing = await this.findByEmail(normalized);
      if (existing && existing.id !== userId) {
        throw new ConflictException('Email already registered');
      }
      update.email = normalized;
    }
    try {
      const [verified] = await this.database.db
        .update(users)
        .set(update)
        .where(
          and(
            eq(users.id, userId),
            eq(users.emailVerificationToken, token.trim()),
            sql`(${users.emailVerificationExpires} is null or ${users.emailVerificationExpires} >= clock_timestamp())`,
          ),
        )
        .returning({ id: users.id });
      return Boolean(verified);
    } catch (err) {
      if (postgresCode(err) === '23505') {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
  }

  /** Marks the account's current address as verified (used after a pre-signup code check). */
  async markEmailVerifiedAt(userId: number) {
    await this.database.db
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(eq(users.id, userId));
  }

  // Hashes are sha256 of "email:value"; codes and verification tokens are never stored raw.

  private signupHash(email: string, value: string) {
    return createHash('sha256')
      .update(`${normalizeEmail(email)}:${value}`)
      .digest('hex');
  }

  /** Stores (or replaces) the 6-digit sign-up code for an email that may not have an account yet. */
  async saveSignupCode(email: string, code: string, expiresAt: Date) {
    const normalized = normalizeEmail(email);
    await this.database.db
      .insert(signupEmailVerifications)
      .values({
        email: normalized,
        codeHash: this.signupHash(normalized, code),
        attempts: 0,
        expiresAt,
        verificationTokenHash: null,
        verificationExpiresAt: null,
      })
      .onConflictDoUpdate({
        target: signupEmailVerifications.email,
        set: {
          codeHash: this.signupHash(normalized, code),
          attempts: 0,
          expiresAt,
          verificationTokenHash: null,
          verificationExpiresAt: null,
          updatedAt: sql`now()`,
        },
      });
  }

  async findSignupVerification(email: string) {
    const [row] = await this.database.db
      .select()
      .from(signupEmailVerifications)
      .where(eq(signupEmailVerifications.email, normalizeEmail(email)))
      .limit(1);
    return row ?? null;
  }

  /** Hashes a candidate code the same way it was stored, for comparison by the caller. */
  hashSignupCode(email: string, code: string) {
    return this.signupHash(email, code);
  }

  async recordFailedSignupCode(email: string) {
    const [row] = await this.database.db
      .update(signupEmailVerifications)
      .set({ attempts: sql`${signupEmailVerifications.attempts} + 1` })
      .where(eq(signupEmailVerifications.email, normalizeEmail(email)))
      .returning({ attempts: signupEmailVerifications.attempts });
    return row?.attempts ?? null;
  }

  /** Exchanges a correct code for a verification token (stored hashed); the code is cleared. */
  async saveSignupVerificationToken(
    email: string,
    token: string,
    expiresAt: Date,
  ) {
    const [row] = await this.database.db
      .update(signupEmailVerifications)
      .set({
        codeHash: null,
        verificationTokenHash: this.signupHash(email, token),
        verificationExpiresAt: expiresAt,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(signupEmailVerifications.email, normalizeEmail(email)),
          gt(signupEmailVerifications.expiresAt, new Date()),
        ),
      )
      .returning({ id: signupEmailVerifications.id });
    return Boolean(row);
  }

  /** Clears a code after it was used to sign in (passwordless login consumes the code). */
  async clearSignupCode(email: string) {
    await this.database.db
      .update(signupEmailVerifications)
      .set({
        codeHash: null,
        attempts: 0,
        updatedAt: sql`now()`,
      })
      .where(eq(signupEmailVerifications.email, normalizeEmail(email)));
  }

  /** Consumes a verification token exactly once; returns false when missing or expired. */
  async consumeSignupVerificationToken(email: string, token: string) {
    const [row] = await this.database.db
      .update(signupEmailVerifications)
      .set({
        verificationTokenHash: null,
        verificationExpiresAt: null,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(signupEmailVerifications.email, normalizeEmail(email)),
          eq(
            signupEmailVerifications.verificationTokenHash,
            this.signupHash(email, token),
          ),
          gt(signupEmailVerifications.verificationExpiresAt, new Date()),
        ),
      )
      .returning({ id: signupEmailVerifications.id });
    return Boolean(row);
  }

  /** Profile photo bytes for `GET /users/:id/avatar`. */
  async getAvatar(userId: number) {
    const [row] = await this.database.db
      .select()
      .from(userAvatars)
      .where(eq(userAvatars.userId, userId))
      .limit(1);
    return row;
  }

  /**
   * Saves a profile photo. Data URLs are stored in user_avatars and the user row keeps only a
   * short, versioned URL; https URLs are kept as they are; '' removes the photo.
   */
  private async saveAvatar(userId: number, avatar: string | null) {
    if (!avatar) {
      await this.database.db
        .delete(userAvatars)
        .where(eq(userAvatars.userId, userId));
      return null;
    }
    const match = AVATAR_DATA_URL.exec(avatar);
    if (!match) {
      await this.database.db
        .delete(userAvatars)
        .where(eq(userAvatars.userId, userId));
      return avatar;
    }
    const contentType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    const data = match[2].replace(/\s+/g, '');
    if (Buffer.byteLength(data, 'base64') > MAX_AVATAR_BYTES) {
      throw new BadRequestException(
        'Profile photos must be smaller than 512 KB',
      );
    }
    const version = createHash('sha256')
      .update(data)
      .digest('hex')
      .slice(0, 12);
    await this.database.db
      .insert(userAvatars)
      .values({ userId, contentType, data, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: userAvatars.userId,
        set: { contentType, data, updatedAt: new Date() },
      });
    return `/users/${userId}/avatar?v=${version}`;
  }

  async updateEmail(userId: number, email: string) {
    const normalized = normalizeEmail(email);
    const existing = await this.findByEmail(normalized);
    if (existing && existing.id !== userId) {
      throw new ConflictException('Email already registered');
    }
    try {
      await this.database.db
        .update(users)
        .set({ email: normalized, updatedAt: new Date() })
        .where(eq(users.id, userId));
    } catch (err) {
      if (postgresCode(err) === '23505') {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
  }

  /** Applies only the listed profile fields; unknown keys are never written. */
  async updateProfile(userId: number, data: ProfileFields) {
    const update: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (data.name !== undefined) update.name = data.name.trim();
    if (data.bio !== undefined) update.bio = data.bio || null;
    if (data.avatar !== undefined) {
      update.avatar = await this.saveAvatar(userId, data.avatar);
    }
    if (data.language !== undefined) update.language = data.language;
    if (data.timezone !== undefined) update.timezone = data.timezone;
    if (data.emailNotifications !== undefined)
      update.emailNotifications = data.emailNotifications;
    if (data.pushNotifications !== undefined)
      update.pushNotifications = data.pushNotifications;
    if (data.inAppNotifications !== undefined)
      update.inAppNotifications = data.inAppNotifications;
    if (data.department !== undefined) update.department = data.department;
    if (data.role !== undefined) update.role = data.role;
    if (data.status !== undefined) update.status = data.status;

    await this.database.db
      .update(users)
      .set(update)
      .where(eq(users.id, userId));

    // A suspended account must also lose its open live-chat connections.
    if (data.status !== undefined && data.status.toLowerCase() !== 'active') {
      this.realtime.disconnectUser(userId);
    }
  }

  /**
   * Deletes an account in one transaction. Workspaces the user owns alone are deleted with it;
   * owning a workspace that still has other members blocks deletion. Content the user created
   * in shared workspaces is kept and detached from the account.
   */
  async deleteUser(userId: number) {
    const user = await this.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const owned =
      await this.workspacesService.getOwnedWorkspacesWithOtherMembers(userId);
    const shared = owned.filter((ws) => ws.otherMembers > 0);
    if (shared.length > 0) {
      throw new ConflictException(
        `This account owns workspaces that still have other members (${shared
          .map((ws) => `"${ws.name}"`)
          .join(
            ', ',
          )}). Delete those workspaces or remove their members first.`,
      );
    }

    const storageKeys = await this.database.db.transaction(async (tx) => {
      const keys: string[] = [];
      for (const ws of owned) {
        keys.push(...(await this.workspacesService.purgeWorkspace(tx, ws.id)));
      }

      // Memberships and personal data
      await tx
        .delete(workspaceMembers)
        .where(eq(workspaceMembers.userId, userId));
      await tx.delete(channelMembers).where(eq(channelMembers.userId, userId));
      await tx.delete(projectMembers).where(eq(projectMembers.userId, userId));
      await tx.delete(teamMembers).where(eq(teamMembers.userId, userId));
      await tx.delete(boardMembers).where(eq(boardMembers.userId, userId));
      await tx
        .delete(meetingAttendees)
        .where(eq(meetingAttendees.userId, userId));
      await tx.delete(notifications).where(eq(notifications.userId, userId));
      await tx.delete(settings).where(eq(settings.userId, userId));
      await tx.delete(taskComments).where(eq(taskComments.userId, userId));
      await tx.delete(taskActivities).where(eq(taskActivities.userId, userId));

      // Shared content stays in its workspace, detached from the deleted account.
      await tx
        .update(channelMembers)
        .set({ addedById: null })
        .where(eq(channelMembers.addedById, userId));
      await tx
        .update(channels)
        .set({ creatorId: null })
        .where(eq(channels.creatorId, userId));
      await tx
        .update(messages)
        .set({ senderId: null })
        .where(eq(messages.senderId, userId));
      await tx
        .update(messages)
        .set({ receiverId: null })
        .where(eq(messages.receiverId, userId));
      await tx
        .update(files)
        .set({ uploadedById: null })
        .where(eq(files.uploadedById, userId));
      await tx
        .update(documents)
        .set({ authorId: null })
        .where(eq(documents.authorId, userId));
      await tx
        .update(meetings)
        .set({ organizerId: null })
        .where(eq(meetings.organizerId, userId));
      await tx
        .update(reports)
        .set({ generatedById: null })
        .where(eq(reports.generatedById, userId));
      await tx
        .update(tasks)
        .set({ assigneeId: null })
        .where(eq(tasks.assigneeId, userId));
      await tx
        .update(tasks)
        .set({ creatorId: null })
        .where(eq(tasks.creatorId, userId));
      await tx
        .update(timeLogs)
        .set({ userId: null })
        .where(eq(timeLogs.userId, userId));
      await tx
        .update(boards)
        .set({ creatorId: null })
        .where(eq(boards.creatorId, userId));
      await tx
        .update(projects)
        .set({ managerId: null })
        .where(eq(projects.managerId, userId));
      await tx
        .update(teams)
        .set({ leadId: null })
        .where(eq(teams.leadId, userId));
      await tx
        .update(teams)
        .set({ managerId: null })
        .where(eq(teams.managerId, userId));
      await tx
        .update(workspaceInvites)
        .set({ invitedById: null })
        .where(eq(workspaceInvites.invitedById, userId));

      await tx.delete(users).where(eq(users.id, userId));
      return keys;
    });
    this.realtime.disconnectUser(userId);
    await this.storage.deleteObjects(storageKeys);
  }

  async updateRole(userId: number, role: string) {
    await this.database.db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  /** True when `userId` is the only remaining platform admin. */
  async isLastAdmin(userId: number) {
    const admins = await this.database.db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.role, 'Admin'), eq(users.role, 'admin')));
    return admins.length === 1 && admins[0].id === userId;
  }
}
