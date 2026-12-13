import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq, and, desc, gt, gte, inArray, ne, or, sql } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { DatabaseService, DbExecutor } from '../database/database.service.js';
import { MailService } from '../mail/mail.service.js';
import { StorageService } from '../storage/storage.service.js';
import { RealtimeService, workspaceRoom } from '../common/realtime.js';
import {
  workspaces,
  workspaceRoles,
  workspaceMembers,
  workspaceInvites,
  workspaceJoinRequests,
  users,
  projects,
  tasks,
  teams,
  teamMembers,
  channels,
  channelMembers,
  projectMembers,
  sprints,
  files,
  meetings,
  meetingAttendees,
  notifications,
  messages,
  boards,
  boardLists,
  boardMembers,
  documents,
  reports,
  timeLogs,
} from '../database/schema.js';
import {
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
} from './dto/create-workspace.dto.js';
import { CreateRoleDto, UpdateRoleDto } from './dto/create-role.dto.js';
import {
  InviteMemberDto,
  UpdateMemberDto,
} from './dto/member-management.dto.js';
import {
  PERMISSION_DEFINITIONS,
  PermissionDefinition,
  WorkspacePermission,
} from './workspace-permissions.js';
import { WorkspaceAccess, hasPermission } from './workspace-access.js';
import { postgresCode } from '../common/database-exception.filter.js';

const KNOWN_PERMISSIONS = new Set<string>(
  PERMISSION_DEFINITIONS.map((p) => p.key),
);

// Namespace for pg_advisory_xact_lock(namespace, userId) while creating a user's default workspace.
const DEFAULT_WORKSPACE_LOCK = 41_001;

/** Consumer email domains are never treated as a company domain for workspace suggestions. */
const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'mail.com',
  'gmx.com',
]);

/** Invitations a workspace may send per day (each one is an email to an outside address). */
const MAX_INVITES_PER_WORKSPACE_PER_DAY = 100;
const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** Id of the #general channel every workspace gets. */
export function generalChannelId(workspaceId: number) {
  return `c-general-ws-${workspaceId}`;
}

/** "alex@example.com" -> "a***@example.com" */
function maskEmail(email: string) {
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 1)}***@${domain}` : '***';
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly mailService: MailService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
  ) {}

  getAvailablePermissions(): PermissionDefinition[] {
    return PERMISSION_DEFINITIONS;
  }

  // --- Workspace lifecycle ---

  private buildSlug(name: string) {
    const slugBase =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'ws';
    return `${slugBase}-${randomBytes(3).toString('hex')}`;
  }

  /** Derives a username base from a display name (first word) or the email local part. */
  private usernameBase(name: string | null | undefined, email: string) {
    const clean = (value: string) =>
      value
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '')
        .replace(/^[^a-z0-9]+/, '')
        .slice(0, 40);
    const fromName = clean((name || '').trim().split(/\s+/)[0] || '');
    if (fromName) return fromName;
    const fromEmail = clean(email.split('@')[0] || '');
    return fromEmail || 'user';
  }

  /** Finds an unused @handle in this workspace, suffixing collisions (-2, -3, …). */
  private async generateUsername(
    db: DbExecutor,
    workspaceId: number,
    name: string | null | undefined,
    email: string,
  ) {
    const base = this.usernameBase(name, email);
    let candidate = base;
    for (let n = 2; n <= 999; n++) {
      const [taken] = await db
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            sql`lower(${workspaceMembers.username}) = ${candidate}`,
          ),
        )
        .limit(1);
      if (!taken) return candidate;
      candidate = `${base.slice(0, 57)}-${n}`;
    }
    return `${base.slice(0, 55)}-${randomBytes(4).toString('hex')}`;
  }

  private async usernameForNewMember(
    db: DbExecutor,
    workspaceId: number,
    userId: number,
  ) {
    const [user] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return this.generateUsername(
      db,
      workspaceId,
      user?.name,
      user?.email ?? '',
    );
  }

  /** Creates a workspace owned by `userId` with owner membership and #general (no seeded roles: the owner creates roles as needed). */
  private async createWorkspaceRecords(
    db: DbExecutor,
    userId: number,
    values: {
      name: string;
      slug: string;
      description: string | null;
      logo: string | null;
      ownerUsername?: string | null;
    },
  ) {
    const inserted = await db
      .insert(workspaces)
      .values({ ...values, ownerId: userId })
      .returning();
    const newWorkspace = inserted[0];

    // No seeded roles: the owner has full access by ownership and creates
    // whatever custom roles/designations the workspace needs.
    await db.insert(workspaceMembers).values({
      workspaceId: newWorkspace.id,
      userId,
      roleId: null,
      customRoleLabel: 'Workspace Owner',
      username:
        values.ownerUsername ??
        (await this.usernameForNewMember(db, newWorkspace.id, userId)),
      status: 'active',
    });

    const channelId = await this.ensureGeneralChannel(
      db,
      newWorkspace.id,
      userId,
    );
    await this.addChannelMember(db, channelId, userId);

    return newWorkspace;
  }

  async createWorkspace(userId: number, dto: CreateWorkspaceDto) {
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Workspace name is required');
    }

    const chosenSlug = dto.slug?.trim().toLowerCase() || null;
    const ownerUsername = dto.ownerUsername?.trim().toLowerCase() || null;
    if (ownerUsername && !/^[a-z0-9][a-z0-9._-]*$/.test(ownerUsername)) {
      throw new BadRequestException(
        'Usernames start with a letter or number and may contain letters, numbers, periods, underscores, and hyphens.',
      );
    }
    if (chosenSlug && !(await this.isSlugAvailable(chosenSlug))) {
      throw new ConflictException(
        'That workspace URL is already taken. Choose a different one.',
      );
    }

    let workspace: typeof workspaces.$inferSelect;
    try {
      workspace = await this.dbService.db.transaction((tx) =>
        this.createWorkspaceRecords(tx, userId, {
          name,
          slug: chosenSlug ?? this.buildSlug(name),
          description: dto.description?.trim() || null,
          logo: dto.logo || null,
          ownerUsername,
        }),
      );
    } catch (err) {
      // 23505 = unique_violation: a chosen slug was taken between check and insert.
      if (postgresCode(err) === '23505') {
        throw new ConflictException(
          'That workspace URL is already taken. Choose a different one.',
        );
      }
      throw err;
    }

    return this.getWorkspaceById(workspace.id, userId);
  }

  /** Whether a workspace URL slug can still be claimed. */
  async isSlugAvailable(rawSlug: string) {
    const slug = rawSlug.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 64) {
      throw new BadRequestException(
        'Workspace URLs may only contain letters, numbers, and hyphens.',
      );
    }
    const [existing] = await this.dbService.db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(sql`lower(${workspaces.slug}) = ${slug}`)
      .limit(1);
    return !existing;
  }

  async getUserWorkspaces(userId: number) {
    // Ensure user has at least one default workspace if none exist
    await this.ensureDefaultWorkspaceForUser(userId);

    const memberRecords = await this.dbService.db
      .select({
        memberId: workspaceMembers.id,
        workspaceId: workspaceMembers.workspaceId,
        customRoleLabel: workspaceMembers.customRoleLabel,
        memberStatus: workspaceMembers.status,
        joinedAt: workspaceMembers.joinedAt,
        roleId: workspaceRoles.id,
        roleName: workspaceRoles.name,
        permissions: workspaceRoles.permissions,
        workspaceName: workspaces.name,
        workspaceSlug: workspaces.slug,
        workspaceDescription: workspaces.description,
        workspaceLogo: workspaces.logo,
        workspaceLogoFileId: workspaces.logoFileId,
        memberUsername: workspaceMembers.username,
        ownerId: workspaces.ownerId,
        createdAt: workspaces.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .leftJoin(workspaceRoles, eq(workspaceMembers.roleId, workspaceRoles.id))
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.status, 'active'),
        ),
      )
      .orderBy(desc(workspaces.createdAt));

    return memberRecords.map((r) => {
      const isOwner = r.ownerId === userId;
      return {
        id: r.workspaceId,
        name: r.workspaceName,
        slug: r.workspaceSlug,
        description: r.workspaceDescription,
        logo: r.workspaceLogo,
        logoFileId: r.workspaceLogoFileId,
        ownerId: r.ownerId,
        isOwner,
        createdAt: r.createdAt,
        currentMember: {
          roleId: r.roleId,
          username: r.memberUsername,
          roleName: isOwner ? 'Owner' : r.roleName || 'Member',
          customRoleLabel: r.customRoleLabel || r.roleName || 'Member',
          permissions: isOwner
            ? PERMISSION_DEFINITIONS.map((p) => p.key)
            : (r.permissions as string[]) || [],
        },
      };
    });
  }

  async getWorkspaceById(
    workspaceId: number,
    userId: number,
  ): Promise<
    typeof workspaces.$inferSelect & {
      isOwner: boolean;
      currentMember: {
        roleId: number | null;
        username: string | null;
        roleName: string;
        customRoleLabel: string;
        permissions: string[];
      };
    }
  > {
    const access = await this.requireAccess(userId, workspaceId);

    const [ws] = await this.dbService.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));

    const [member] = await this.dbService.db
      .select({
        roleId: workspaceMembers.roleId,
        username: workspaceMembers.username,
      })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );

    return {
      ...ws,
      isOwner: access.isOwner,
      currentMember: {
        roleId: member?.roleId ?? null,
        username: member?.username ?? null,
        roleName: access.role,
        customRoleLabel: access.customRoleLabel,
        permissions: access.permissions,
      },
    };
  }

  /**
   * Public workspace summary for a URL slug, shown before sign-in (Slack's workspace
   * sign-in page identifies the workspace the same way). Never exposes members.
   */
  async getWorkspaceBySlug(slug: string) {
    const normalized = slug.trim().toLowerCase();
    const [ws] = await this.dbService.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        description: workspaces.description,
        logo: workspaces.logo,
        logoFileId: workspaces.logoFileId,
      })
      .from(workspaces)
      .where(sql`lower(${workspaces.slug}) = ${normalized}`)
      .limit(1);
    if (!ws) {
      throw new NotFoundException(
        'We couldn\u2019t find a workspace with that address. Check the link and try again.',
      );
    }
    return ws;
  }

  /**
   * Resolves where a workspace's public logo lives: a redirect to the uploaded
   * file's download URL, or to an https logo URL. Logos are public by design —
   * they are shown on pre-sign-in pages (join/find-workspaces).
   */
  async getWorkspaceLogoTarget(slug: string) {
    const workspace = await this.getWorkspaceBySlug(slug);
    if (workspace.logoFileId) {
      const [file] = await this.dbService.db
        .select({ storageKey: files.storageKey, name: files.name })
        .from(files)
        .where(eq(files.id, workspace.logoFileId))
        .limit(1);
      if (!file?.storageKey) {
        throw new NotFoundException('Workspace logo not found');
      }
      return {
        redirectUrl: await this.storage.createDownloadUrl(
          file.storageKey,
          file.name || 'logo',
        ),
      };
    }
    if (workspace.logo && /^https?:\/\//i.test(workspace.logo)) {
      return { redirectUrl: workspace.logo };
    }
    throw new NotFoundException('This workspace has no logo');
  }

  /**
   * Slack-style email directory used before sign-in: the workspaces this address belongs
   * to, its pending invitations (no tokens), and workspaces owned from the same company
   * email domain. Like Slack's "find your workspaces" page, knowing the address is enough
   * to list workspace *names*; credentials are still required to enter any of them.
   */
  async findDirectoryForEmail(rawEmail: string) {
    const email = normalizeEmail(rawEmail);
    const [user] = await this.dbService.db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    const workspacesOfUser = user
      ? await this.dbService.db
          .select({
            id: workspaces.id,
            name: workspaces.name,
            slug: workspaces.slug,
            description: workspaces.description,
            logo: workspaces.logo,
            logoFileId: workspaces.logoFileId,
            username: workspaceMembers.username,
            customRoleLabel: workspaceMembers.customRoleLabel,
            roleName: workspaceRoles.name,
            ownerId: workspaces.ownerId,
          })
          .from(workspaceMembers)
          .innerJoin(
            workspaces,
            eq(workspaceMembers.workspaceId, workspaces.id),
          )
          .leftJoin(
            workspaceRoles,
            eq(workspaceMembers.roleId, workspaceRoles.id),
          )
          .where(
            and(
              eq(workspaceMembers.userId, user.id),
              eq(workspaceMembers.status, 'active'),
            ),
          )
          .orderBy(desc(workspaces.createdAt))
      : [];

    const pending = await this.inviteDetailsQuery()
      .where(
        and(
          eq(workspaceInvites.email, email),
          eq(workspaceInvites.status, 'pending'),
          gt(workspaceInvites.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(workspaceInvites.createdAt));

    const pendingInvites = pending.map((invite) => ({
      workspaceId: invite.workspaceId,
      workspaceName: invite.workspaceName,
      roleName: invite.customRoleLabel || invite.roleName || 'Member',
      inviterName: invite.inviterName ?? 'A teammate',
      expiresAt: invite.expiresAt,
    }));

    // Suggest workspaces owned by someone at the same (non-public) email domain, the way
    // Slack suggests joining a workspace whose confirmed domain matches your address.
    const domain = email.split('@')[1] ?? '';
    const memberWorkspaceIds = new Set(workspacesOfUser.map((w) => w.id));
    const suggestedWorkspaces =
      domain && !PUBLIC_EMAIL_DOMAINS.has(domain)
        ? (
            await this.dbService.db
              .select({
                id: workspaces.id,
                name: workspaces.name,
                slug: workspaces.slug,
                description: workspaces.description,
                logo: workspaces.logo,
                logoFileId: workspaces.logoFileId,
              })
              .from(workspaces)
              .innerJoin(users, eq(workspaces.ownerId, users.id))
              .where(sql`lower(${users.email}) LIKE ${`%@${domain}`}`)
              .limit(10)
          ).filter((w) => !memberWorkspaceIds.has(w.id))
        : [];

    // Active member counts, so similarly-named workspaces are distinguishable.
    const countIds = [
      ...workspacesOfUser.map((w) => w.id),
      ...suggestedWorkspaces.map((w) => w.id),
    ];
    const memberCounts = new Map<number, number>();
    if (countIds.length > 0) {
      const countRows = await this.dbService.db
        .select({
          workspaceId: workspaceMembers.workspaceId,
          count: sql<number>`count(*)::int`,
        })
        .from(workspaceMembers)
        .where(
          and(
            inArray(workspaceMembers.workspaceId, countIds),
            eq(workspaceMembers.status, 'active'),
          ),
        )
        .groupBy(workspaceMembers.workspaceId);
      for (const row of countRows) memberCounts.set(row.workspaceId, row.count);
    }

    return {
      accountExists: Boolean(user),
      workspaces: workspacesOfUser.map((w) => ({
        id: w.id,
        name: w.name,
        slug: w.slug,
        description: w.description,
        logo: w.logo,
        logoFileId: w.logoFileId,
        username: w.username,
        memberCount: memberCounts.get(w.id) ?? 0,
        isOwner: w.ownerId === user?.id,
        roleName: w.customRoleLabel || w.roleName || 'Member',
      })),
      pendingInvites,
      suggestedWorkspaces: suggestedWorkspaces.map((w) => ({
        ...w,
        memberCount: memberCounts.get(w.id) ?? 0,
      })),
    };
  }

  /**
   * Records a join request for a workspace addressed by slug (Slack's domain join).
   * Idempotent while pending; already-members are told to sign in instead.
   */
  async requestJoinWorkspace(
    slug: string,
    rawEmail: string,
    rawName?: string,
    rawMessage?: string,
  ) {
    const workspace = await this.getWorkspaceBySlug(slug);
    const email = normalizeEmail(rawEmail);
    const summary = {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
    };

    const [existingUser] = await this.dbService.db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);
    if (existingUser) {
      const [member] = await this.dbService.db
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspace.id),
            eq(workspaceMembers.userId, existingUser.id),
            eq(workspaceMembers.status, 'active'),
          ),
        )
        .limit(1);
      if (member) {
        throw new ConflictException(
          'That email already belongs to this workspace. Sign in instead.',
        );
      }
    }

    const [pending] = await this.dbService.db
      .select({ id: workspaceJoinRequests.id })
      .from(workspaceJoinRequests)
      .where(
        and(
          eq(workspaceJoinRequests.workspaceId, workspace.id),
          eq(workspaceJoinRequests.email, email),
          eq(workspaceJoinRequests.status, 'pending'),
        ),
      )
      .limit(1);
    if (pending) {
      return { status: 'pending', alreadyRequested: true, workspace: summary };
    }

    try {
      await this.dbService.db.insert(workspaceJoinRequests).values({
        workspaceId: workspace.id,
        email,
        name: rawName?.trim() || null,
        message: rawMessage?.trim() || null,
      });
    } catch (err) {
      if (postgresCode(err) === '23505') {
        return {
          status: 'pending',
          alreadyRequested: true,
          workspace: summary,
        };
      }
      throw err;
    }
    return { status: 'pending', alreadyRequested: false, workspace: summary };
  }

  /** Pending join requests for a workspace, for members who can invite. */
  async getWorkspaceJoinRequests(workspaceId: number, userId: number) {
    await this.requireAccess(userId, workspaceId, 'members:invite');
    const rows = await this.dbService.db
      .select({
        id: workspaceJoinRequests.id,
        workspaceId: workspaceJoinRequests.workspaceId,
        email: workspaceJoinRequests.email,
        name: workspaceJoinRequests.name,
        message: workspaceJoinRequests.message,
        createdAt: workspaceJoinRequests.createdAt,
      })
      .from(workspaceJoinRequests)
      .where(
        and(
          eq(workspaceJoinRequests.workspaceId, workspaceId),
          eq(workspaceJoinRequests.status, 'pending'),
        ),
      )
      .orderBy(desc(workspaceJoinRequests.createdAt));
    return rows;
  }

  /**
   * Accepts (sends the usual emailed invitation, with the role chosen by the
   * approving admin) or declines a join request. Accepting reuses inviteMember,
   * including its daily invite limit. When the workspace defines roles, a role
   * must be chosen before approving; with no roles defined, approving invites
   * the requester role-less.
   */
  async decideJoinRequest(
    workspaceId: number,
    requestId: number,
    userId: number,
    accept: boolean,
    roleId?: number,
  ) {
    const access = await this.requireAccess(
      userId,
      workspaceId,
      'members:invite',
    );
    const prepared = await this.dbService.db.transaction(async (tx) => {
      const [request] = await tx
        .select()
        .from(workspaceJoinRequests)
        .where(
          and(
            eq(workspaceJoinRequests.id, requestId),
            eq(workspaceJoinRequests.workspaceId, workspaceId),
          ),
        )
        .for('update');
      if (!request || request.status !== 'pending') {
        throw new NotFoundException(
          'Join request not found or no longer pending',
        );
      }

      let invitation:
        | Awaited<ReturnType<WorkspacesService['prepareWorkspaceInvite']>>
        | undefined;
      if (accept) {
        try {
          invitation = await this.prepareWorkspaceInvite(
            tx,
            workspaceId,
            userId,
            access,
            { email: request.email, roleId },
            true,
          );
        } catch (err) {
          // Existing membership already fulfills the request.
          if (!(err instanceof ConflictException)) throw err;
        }
      }

      await tx
        .update(workspaceJoinRequests)
        .set({
          status: accept ? 'accepted' : 'declined',
          decidedById: userId,
          decidedAt: new Date(),
          updatedAt: sql`now()`,
        })
        .where(eq(workspaceJoinRequests.id, requestId));
      return invitation;
    });

    const invitationDelivery = prepared
      ? (await this.deliverWorkspaceInvite(prepared.mail))
        ? 'sent'
        : 'failed'
      : 'not-needed';
    return {
      success: true,
      status: accept ? 'accepted' : 'declined',
      invitationDelivery,
    };
  }

  async getJoinRequestStatus(workspaceId: number, userId: number) {
    const [account] = await this.dbService.db
      .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, userId));
    if (!account) throw new NotFoundException('Account not found');

    const [member] = await this.dbService.db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.status, 'active'),
        ),
      );
    const email = normalizeEmail(account.email);
    const accountStatus = {
      email,
      emailVerified: !!account.emailVerifiedAt,
      isMember: !!member,
    };
    if (!account.emailVerifiedAt) {
      return { ...accountStatus, request: null, inviteToken: null };
    }

    const [request] = await this.dbService.db
      .select({
        id: workspaceJoinRequests.id,
        status: workspaceJoinRequests.status,
        createdAt: workspaceJoinRequests.createdAt,
      })
      .from(workspaceJoinRequests)
      .where(
        and(
          eq(workspaceJoinRequests.workspaceId, workspaceId),
          eq(workspaceJoinRequests.email, email),
        ),
      )
      .orderBy(desc(workspaceJoinRequests.id))
      .limit(1);
    const [invite] = await this.dbService.db
      .select({ token: workspaceInvites.token })
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.workspaceId, workspaceId),
          eq(workspaceInvites.email, email),
          eq(workspaceInvites.status, 'pending'),
          gt(workspaceInvites.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(workspaceInvites.id))
      .limit(1);
    return {
      ...accountStatus,
      request: request ?? null,
      inviteToken: invite?.token ?? null,
    };
  }

  /**
   * Join requests relevant to the signed-in user: incoming ones for workspaces they
   * can invite to, and their own outgoing pending requests (by verified account email).
   */
  async getMyJoinRequests(userId: number) {
    const myWorkspaces = await this.getUserWorkspaces(userId);
    const adminIds = myWorkspaces
      .filter(
        (w) =>
          w.isOwner || w.currentMember.permissions.includes('members:invite'),
      )
      .map((w) => w.id);

    const incoming =
      adminIds.length > 0
        ? await this.dbService.db
            .select({
              id: workspaceJoinRequests.id,
              workspaceId: workspaceJoinRequests.workspaceId,
              workspaceName: workspaces.name,
              workspaceSlug: workspaces.slug,
              email: workspaceJoinRequests.email,
              name: workspaceJoinRequests.name,
              message: workspaceJoinRequests.message,
              createdAt: workspaceJoinRequests.createdAt,
            })
            .from(workspaceJoinRequests)
            .innerJoin(
              workspaces,
              eq(workspaceJoinRequests.workspaceId, workspaces.id),
            )
            .where(
              and(
                inArray(workspaceJoinRequests.workspaceId, adminIds),
                eq(workspaceJoinRequests.status, 'pending'),
              ),
            )
            .orderBy(desc(workspaceJoinRequests.createdAt))
        : [];

    const [user] = await this.dbService.db
      .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const outgoing = user?.emailVerifiedAt
      ? await this.dbService.db
          .select({
            id: workspaceJoinRequests.id,
            workspaceName: workspaces.name,
            workspaceSlug: workspaces.slug,
            status: workspaceJoinRequests.status,
            createdAt: workspaceJoinRequests.createdAt,
          })
          .from(workspaceJoinRequests)
          .innerJoin(
            workspaces,
            eq(workspaceJoinRequests.workspaceId, workspaces.id),
          )
          .where(
            and(
              eq(workspaceJoinRequests.email, normalizeEmail(user.email)),
              eq(workspaceJoinRequests.status, 'pending'),
            ),
          )
          .orderBy(desc(workspaceJoinRequests.createdAt))
      : [];

    return { incoming, outgoing };
  }

  async updateWorkspace(
    workspaceId: number,
    userId: number,
    dto: UpdateWorkspaceDto,
  ) {
    await this.requireAccess(userId, workspaceId, 'workspace:manage');

    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) {
      throw new BadRequestException('Workspace name cannot be empty');
    }

    if (dto.logoFileId !== undefined && dto.logoFileId !== null) {
      const [file] = await this.dbService.db
        .select({ id: files.id, type: files.type })
        .from(files)
        .where(
          and(eq(files.id, dto.logoFileId), eq(files.workspaceId, workspaceId)),
        )
        .limit(1);
      if (!file) {
        throw new BadRequestException('Logo file not found in this workspace');
      }
      if (file.type && !file.type.startsWith('image/')) {
        throw new BadRequestException('Workspace logo must be an image');
      }
    }

    const [updated] = await this.dbService.db
      .update(workspaces)
      .set({
        ...(name ? { name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() || null }
          : {}),
        ...(dto.logo !== undefined ? { logo: dto.logo || null } : {}),
        ...(dto.logoFileId !== undefined
          ? {
              logoFileId: dto.logoFileId,
              // The uploaded file takes precedence over any free-form logo value.
              ...(dto.logoFileId ? { logo: null } : {}),
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(workspaces.id, workspaceId))
      .returning();

    return updated;
  }

  // --- Roles & Permissions Management ---

  private validatePermissionKeys(permissions: string[]) {
    const unknown = permissions.filter((p) => !KNOWN_PERMISSIONS.has(p));
    if (unknown.length > 0) {
      throw new BadRequestException(
        `Unknown permissions: ${unknown.join(', ')}`,
      );
    }
    return [...new Set(permissions)];
  }

  /** Non-owners may only grant (or manage roles holding) permissions they hold themselves. */
  private assertCanGrant(access: WorkspaceAccess, permissions: unknown) {
    if (access.isOwner) return;
    const list = Array.isArray(permissions) ? (permissions as string[]) : [];
    const missing = list.filter((p) => !access.permissions.includes(p));
    if (missing.length > 0) {
      throw new ForbiddenException(
        `You cannot grant or manage permissions you do not have: ${missing.join(', ')}`,
      );
    }
  }

  private async getRoleInWorkspace(
    db: DbExecutor,
    workspaceId: number,
    roleId: number,
  ) {
    const [role] = await db
      .select()
      .from(workspaceRoles)
      .where(
        and(
          eq(workspaceRoles.id, roleId),
          eq(workspaceRoles.workspaceId, workspaceId),
        ),
      );
    if (!role) {
      throw new BadRequestException('Role does not belong to this workspace');
    }
    return role;
  }

  async getRoles(workspaceId: number, userId: number) {
    await this.requireAccess(userId, workspaceId);

    return this.dbService.db
      .select()
      .from(workspaceRoles)
      .where(eq(workspaceRoles.workspaceId, workspaceId))
      .orderBy(workspaceRoles.id);
  }

  async createRole(workspaceId: number, userId: number, dto: CreateRoleDto) {
    const access = await this.requireAccess(
      userId,
      workspaceId,
      'roles:manage',
    );
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('Role name is required');
    }
    const permissions = this.validatePermissionKeys(dto.permissions || []);
    this.assertCanGrant(access, permissions);
    await this.assertRoleNameAvailable(workspaceId, name);

    const [role] = await this.dbService.db
      .insert(workspaceRoles)
      .values({
        workspaceId,
        name,
        description: dto.description?.trim() || null,
        permissions,
      })
      .returning();

    return role;
  }

  async updateRole(
    workspaceId: number,
    roleId: number,
    userId: number,
    dto: UpdateRoleDto,
  ) {
    const access = await this.requireAccess(
      userId,
      workspaceId,
      'roles:manage',
    );

    const [existing] = await this.dbService.db
      .select()
      .from(workspaceRoles)
      .where(
        and(
          eq(workspaceRoles.id, roleId),
          eq(workspaceRoles.workspaceId, workspaceId),
        ),
      );

    if (!existing) {
      throw new NotFoundException('Role not found');
    }

    // Managing a role requires holding everything it currently grants.
    this.assertCanGrant(access, existing.permissions);

    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) {
      throw new BadRequestException('Role name cannot be empty');
    }
    if (name && name.toLowerCase() !== existing.name.toLowerCase()) {
      await this.assertRoleNameAvailable(workspaceId, name, roleId);
    }

    let permissions: string[] | undefined;
    if (dto.permissions) {
      permissions = this.validatePermissionKeys(dto.permissions);
      this.assertCanGrant(access, permissions);
    }

    const changes = {
      ...(name ? { name } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description.trim() || null }
        : {}),
      ...(permissions ? { permissions } : {}),
    };
    if (Object.keys(changes).length === 0) {
      return existing;
    }

    const [updated] = await this.dbService.db
      .update(workspaceRoles)
      .set(changes)
      .where(eq(workspaceRoles.id, roleId))
      .returning();

    return updated;
  }

  /** Role names are unique within a workspace, ignoring case. */
  private async assertRoleNameAvailable(
    workspaceId: number,
    name: string,
    exceptRoleId?: number,
  ) {
    const [clash] = await this.dbService.db
      .select({ id: workspaceRoles.id })
      .from(workspaceRoles)
      .where(
        and(
          eq(workspaceRoles.workspaceId, workspaceId),
          sql`lower(${workspaceRoles.name}) = ${name.toLowerCase()}`,
          exceptRoleId ? ne(workspaceRoles.id, exceptRoleId) : undefined,
        ),
      )
      .limit(1);
    if (clash) {
      throw new ConflictException(`A role named "${name}" already exists`);
    }
  }

  async deleteRole(workspaceId: number, roleId: number, userId: number) {
    const access = await this.requireAccess(
      userId,
      workspaceId,
      'roles:manage',
    );

    const [existing] = await this.dbService.db
      .select()
      .from(workspaceRoles)
      .where(
        and(
          eq(workspaceRoles.id, roleId),
          eq(workspaceRoles.workspaceId, workspaceId),
        ),
      );

    if (!existing) {
      throw new NotFoundException('Role not found');
    }

    this.assertCanGrant(access, existing.permissions);

    await this.dbService.db.transaction(async (tx) => {
      // Displaced members/invites simply lose their role (no built-in fallback).
      const fallbackRoleId = null;
      await tx
        .update(workspaceMembers)
        .set({ roleId: fallbackRoleId })
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.roleId, roleId),
          ),
        );
      await tx
        .update(workspaceInvites)
        .set({ roleId: fallbackRoleId })
        .where(
          and(
            eq(workspaceInvites.workspaceId, workspaceId),
            eq(workspaceInvites.roleId, roleId),
          ),
        );
      await tx.delete(workspaceRoles).where(eq(workspaceRoles.id, roleId));
    });

    return { success: true, message: 'Role deleted successfully' };
  }

  // --- Members Management ---

  async getMembers(workspaceId: number, userId: number) {
    await this.requireAccess(userId, workspaceId);

    return this.dbService.db
      .select({
        memberId: workspaceMembers.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        avatar: users.avatar,
        department: users.department,
        presence: users.presence,
        status: workspaceMembers.status,
        joinedAt: workspaceMembers.joinedAt,
        username: workspaceMembers.username,
        customRoleLabel: workspaceMembers.customRoleLabel,
        roleId: workspaceRoles.id,
        roleName: workspaceRoles.name,
        permissions: workspaceRoles.permissions,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .leftJoin(workspaceRoles, eq(workspaceMembers.roleId, workspaceRoles.id))
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      .orderBy(users.name);
  }

  /** Changes the caller's own @handle in this workspace (unique per workspace). */
  async updateMyUsername(
    workspaceId: number,
    userId: number,
    rawUsername: string,
  ) {
    await this.requireAccess(userId, workspaceId);
    const username = rawUsername.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(username) || username.length > 64) {
      throw new BadRequestException(
        'Usernames start with a letter or number and may contain letters, numbers, periods, underscores, and hyphens (max 64 characters).',
      );
    }

    const [taken] = await this.dbService.db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          ne(workspaceMembers.userId, userId),
          sql`lower(${workspaceMembers.username}) = ${username}`,
        ),
      )
      .limit(1);
    if (taken) {
      throw new ConflictException(
        'That username is already taken in this workspace.',
      );
    }

    try {
      await this.dbService.db
        .update(workspaceMembers)
        .set({ username })
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, userId),
          ),
        );
    } catch (err) {
      if (postgresCode(err) === '23505') {
        throw new ConflictException(
          'That username is already taken in this workspace.',
        );
      }
      throw err;
    }
    return { username };
  }

  /** Loads a member row together with the permissions of its current role. */
  private async getMemberWithRole(workspaceId: number, userId: number) {
    const [member] = await this.dbService.db
      .select({
        id: workspaceMembers.id,
        roleId: workspaceMembers.roleId,
        status: workspaceMembers.status,
        roleName: workspaceRoles.name,
        rolePermissions: workspaceRoles.permissions,
      })
      .from(workspaceMembers)
      .leftJoin(workspaceRoles, eq(workspaceMembers.roleId, workspaceRoles.id))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    return member;
  }

  private async getWorkspaceOrThrow(workspaceId: number) {
    const [ws] = await this.dbService.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    if (!ws) {
      throw new NotFoundException('Workspace not found');
    }
    return ws;
  }

  async updateMember(
    workspaceId: number,
    targetUserId: number,
    currentUserId: number,
    dto: UpdateMemberDto,
  ) {
    const access = await this.requireAccess(
      currentUserId,
      workspaceId,
      'members:assign_role',
    );
    const ws = await this.getWorkspaceOrThrow(workspaceId);

    const target = await this.getMemberWithRole(workspaceId, targetUserId);
    if (!target) {
      throw new NotFoundException('Member not found in this workspace');
    }

    const changesAccess = dto.roleId !== undefined || dto.status !== undefined;
    if (changesAccess && ws.ownerId === targetUserId) {
      throw new ForbiddenException(
        "The workspace owner's role and status cannot be changed",
      );
    }
    if (changesAccess && targetUserId === currentUserId && !access.isOwner) {
      throw new ForbiddenException('You cannot change your own role or status');
    }

    // Only manage members whose current role is within the caller's own permissions.
    this.assertCanGrant(access, target.rolePermissions);

    if (dto.roleId) {
      const role = await this.getRoleInWorkspace(
        this.dbService.db,
        workspaceId,
        dto.roleId,
      );
      this.assertCanGrant(access, role.permissions);
    }

    const changes = {
      ...(dto.roleId !== undefined ? { roleId: dto.roleId } : {}),
      ...(dto.customRoleLabel !== undefined
        ? { customRoleLabel: dto.customRoleLabel.trim() || null }
        : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
    };
    if (Object.keys(changes).length === 0) {
      const [current] = await this.dbService.db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.id, target.id));
      return current;
    }

    const [updated] = await this.dbService.db
      .update(workspaceMembers)
      .set(changes)
      .where(eq(workspaceMembers.id, target.id))
      .returning();

    if (dto.status !== undefined && dto.status !== 'active') {
      await this.leaveLiveRooms(workspaceId, targetUserId);
    }
    return updated;
  }

  async removeMember(
    workspaceId: number,
    targetUserId: number,
    currentUserId: number,
  ) {
    const access = await this.requireAccess(
      currentUserId,
      workspaceId,
      'members:remove',
    );
    const ws = await this.getWorkspaceOrThrow(workspaceId);

    if (ws.ownerId === targetUserId) {
      throw new BadRequestException(
        'The workspace owner cannot be removed from the workspace',
      );
    }

    const target = await this.getMemberWithRole(workspaceId, targetUserId);
    if (!target) {
      throw new NotFoundException('Member not found in this workspace');
    }
    this.assertCanGrant(access, target.rolePermissions);

    await this.dbService.db.transaction((tx) =>
      this.purgeMembership(tx, workspaceId, targetUserId),
    );
    await this.leaveLiveRooms(workspaceId, targetUserId);

    return { success: true, message: 'Member removed from workspace' };
  }

  /** A member (not the owner) leaves a workspace on their own. */
  async leaveWorkspace(workspaceId: number, userId: number) {
    const ws = await this.getWorkspaceOrThrow(workspaceId);
    if (ws.ownerId === userId) {
      throw new BadRequestException(
        'Transfer ownership to another member before leaving this workspace',
      );
    }
    const member = await this.getMemberWithRole(workspaceId, userId);
    if (!member) {
      throw new NotFoundException('You are not a member of this workspace');
    }
    await this.dbService.db.transaction((tx) =>
      this.purgeMembership(tx, workspaceId, userId),
    );
    await this.leaveLiveRooms(workspaceId, userId);
    return { success: true, message: 'You left the workspace' };
  }

  /**
   * Hands the workspace to another active member, who becomes an Admin and its owner. The
   * previous owner stays on as an Admin.
   */
  async transferOwnership(
    workspaceId: number,
    currentUserId: number,
    newOwnerId: number,
  ) {
    const ws = await this.getWorkspaceOrThrow(workspaceId);
    if (ws.ownerId !== currentUserId) {
      throw new ForbiddenException(
        'Only the workspace owner can transfer ownership',
      );
    }
    if (newOwnerId === currentUserId) {
      throw new BadRequestException('You already own this workspace');
    }
    const target = await this.getMemberWithRole(workspaceId, newOwnerId);
    if (!target || target.status !== 'active') {
      throw new BadRequestException(
        'The new owner must be an active member of this workspace',
      );
    }
    await this.dbService.db.transaction(async (tx) => {
      await tx
        .update(workspaces)
        .set({ ownerId: newOwnerId, updatedAt: new Date() })
        .where(eq(workspaces.id, workspaceId));
      await tx
        .update(workspaceMembers)
        .set({ roleId: null, customRoleLabel: 'Workspace Owner' })
        .where(eq(workspaceMembers.id, target.id));
      // The previous owner stays on as a regular member (no role unless one is assigned).
      const [previous] = await tx
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, currentUserId),
          ),
        );
      if (previous) {
        await tx
          .update(workspaceMembers)
          .set({ roleId: null, customRoleLabel: null, status: 'active' })
          .where(eq(workspaceMembers.id, previous.id));
      } else {
        await tx.insert(workspaceMembers).values({
          workspaceId,
          userId: currentUserId,
          roleId: null,
          username: await this.usernameForNewMember(
            tx,
            workspaceId,
            currentUserId,
          ),
          status: 'active',
        });
      }
    });

    return this.getWorkspaceOrThrow(workspaceId);
  }

  /**
   * Removes a user from everything inside one workspace: membership, channels, projects,
   * teams and boards. Their open tasks go back to unassigned and they stop leading teams,
   * managing projects or attending upcoming meetings there.
   */
  private async purgeMembership(
    tx: DbExecutor,
    workspaceId: number,
    userId: number,
  ) {
    await tx
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );

    const wsChannels = tx
      .select({ id: channels.id })
      .from(channels)
      .where(eq(channels.workspaceId, workspaceId));
    await tx
      .delete(channelMembers)
      .where(
        and(
          eq(channelMembers.userId, userId),
          inArray(channelMembers.channelId, wsChannels),
        ),
      );

    const wsProjects = tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    await tx
      .delete(projectMembers)
      .where(
        and(
          eq(projectMembers.userId, userId),
          inArray(projectMembers.projectId, wsProjects),
        ),
      );
    await tx
      .update(projects)
      .set({ managerId: null })
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          eq(projects.managerId, userId),
        ),
      );

    const wsTeams = tx
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.workspaceId, workspaceId));
    await tx
      .delete(teamMembers)
      .where(
        and(
          eq(teamMembers.userId, userId),
          inArray(teamMembers.teamId, wsTeams),
        ),
      );
    await tx
      .update(teams)
      .set({ leadId: null })
      .where(and(eq(teams.workspaceId, workspaceId), eq(teams.leadId, userId)));
    await tx
      .update(teams)
      .set({ managerId: null })
      .where(
        and(eq(teams.workspaceId, workspaceId), eq(teams.managerId, userId)),
      );

    const wsBoards = tx
      .select({ id: boards.id })
      .from(boards)
      .where(eq(boards.workspaceId, workspaceId));
    await tx
      .delete(boardMembers)
      .where(
        and(
          eq(boardMembers.userId, userId),
          inArray(boardMembers.boardId, wsBoards),
        ),
      );

    await tx
      .update(tasks)
      .set({ assigneeId: null, updatedAt: new Date() })
      .where(
        and(
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.assigneeId, userId),
          ne(tasks.status, 'done'),
        ),
      );

    const upcoming = tx
      .select({ id: meetings.id })
      .from(meetings)
      .where(
        and(
          eq(meetings.workspaceId, workspaceId),
          gt(meetings.startTime, new Date()),
        ),
      );
    await tx
      .delete(meetingAttendees)
      .where(
        and(
          eq(meetingAttendees.userId, userId),
          inArray(meetingAttendees.meetingId, upcoming),
        ),
      );
  }

  /** Takes a user's open sockets out of every live room of a workspace (chat, calls, presence). */
  private async leaveLiveRooms(workspaceId: number, userId: number) {
    const rows = await this.dbService.db
      .select({ id: channels.id })
      .from(channels)
      .where(eq(channels.workspaceId, workspaceId));
    const rooms = rows.flatMap((c) => [c.id, `call:${c.id}`]);
    rooms.push(workspaceRoom(workspaceId));
    this.realtime.removeFromRoom(userId, rooms);
  }

  // --- Channel helpers ---

  /** Creates the workspace's #general channel if it doesn't exist yet and returns its id. */
  private async ensureGeneralChannel(
    db: DbExecutor,
    workspaceId: number,
    creatorId: number | null,
  ) {
    const channelId = generalChannelId(workspaceId);
    await db
      .insert(channels)
      .values({
        id: channelId,
        name: 'general',
        description: 'Company-wide announcements and discussion',
        creatorId,
        workspaceId,
        isTemplate: false,
      })
      .onConflictDoNothing();
    return channelId;
  }

  private async addChannelMember(
    db: DbExecutor,
    channelId: string,
    userId: number,
  ) {
    const [existing] = await db
      .select({ id: channelMembers.id, status: channelMembers.status })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, userId),
        ),
      );

    if (!existing) {
      await db
        .insert(channelMembers)
        .values({ channelId, userId, status: 'accepted' });
    } else if (existing.status !== 'accepted') {
      await db
        .update(channelMembers)
        .set({ status: 'accepted' })
        .where(eq(channelMembers.id, existing.id));
    }
  }

  /** Adds (or re-activates) a workspace member and joins them to #general. */
  private async addMemberToWorkspace(
    db: DbExecutor,
    workspaceId: number,
    userId: number,
    roleId: number | null,
    customRoleLabel: string | null,
  ) {
    const [existing] = await db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );

    if (!existing) {
      await db.insert(workspaceMembers).values({
        workspaceId,
        userId,
        roleId,
        customRoleLabel,
        username: await this.usernameForNewMember(db, workspaceId, userId),
        status: 'active',
      });
    }

    const channelId = await this.ensureGeneralChannel(db, workspaceId, null);
    await this.addChannelMember(db, channelId, userId);
  }

  // --- Invitations ---

  /**
   * Invites an email address. Everyone, including people who already have an account, joins
   * by accepting the emailed link (or the invitation in the app once their email is
   * verified), so an account registered with someone else's address can't be pulled in.
   * Inviting the same address again resends the pending invitation with the same link.
   */
  async inviteMember(
    workspaceId: number,
    currentUserId: number,
    dto: InviteMemberDto,
  ) {
    const access = await this.requireAccess(
      currentUserId,
      workspaceId,
      'members:invite',
    );
    const prepared = await this.dbService.db.transaction((tx) =>
      this.prepareWorkspaceInvite(tx, workspaceId, currentUserId, access, dto),
    );
    const emailDelivered = await this.deliverWorkspaceInvite(prepared.mail);
    return {
      ...prepared.invite,
      inviteUrl: prepared.mail.inviteLink,
      emailDelivered,
    };
  }

  private async prepareWorkspaceInvite(
    db: DbExecutor,
    workspaceId: number,
    currentUserId: number,
    access: WorkspaceAccess,
    dto: InviteMemberDto,
    requireRole = false,
  ) {
    const [workspace] = await db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for('no key update');
    if (!workspace) throw new NotFoundException('Workspace not found');

    if (requireRole && !dto.roleId) {
      const [anyRole] = await db
        .select({ id: workspaceRoles.id })
        .from(workspaceRoles)
        .where(eq(workspaceRoles.workspaceId, workspaceId))
        .limit(1);
      if (anyRole)
        throw new BadRequestException(
          'Choose a role before approving this join request.',
        );
    }

    const email = normalizeEmail(dto.email);
    const role = dto.roleId
      ? await this.getRoleInWorkspace(db, workspaceId, dto.roleId)
      : null;
    if (role) this.assertCanGrant(access, role.permissions);
    const customRoleLabel = dto.customRoleLabel?.trim() || null;

    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);

    if (existingUser) {
      if (existingUser.id === currentUserId) {
        throw new BadRequestException('You cannot invite yourself');
      }
      const [existingMember] = await db
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, existingUser.id),
          ),
        );

      if (existingMember) {
        throw new ConflictException(
          'User is already a member of this workspace',
        );
      }
    }

    const [{ sentToday }] = await db
      .select({ sentToday: sql<number>`count(*)::int` })
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.workspaceId, workspaceId),
          gte(
            workspaceInvites.createdAt,
            new Date(Date.now() - 24 * 60 * 60 * 1000),
          ),
        ),
      );
    if (sentToday >= MAX_INVITES_PER_WORKSPACE_PER_DAY) {
      throw new HttpException(
        `This workspace has sent ${MAX_INVITES_PER_WORKSPACE_PER_DAY} invitations in the last 24 hours. Try again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const expiresAt = new Date(Date.now() + INVITE_LIFETIME_MS);
    const [pending] = await db
      .select()
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.workspaceId, workspaceId),
          eq(workspaceInvites.email, email),
          eq(workspaceInvites.status, 'pending'),
          gt(workspaceInvites.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(workspaceInvites.createdAt))
      .limit(1)
      .for('update');

    const [invite] = pending
      ? await db
          .update(workspaceInvites)
          .set({
            roleId: role?.id ?? null,
            customRoleLabel,
            invitedById: currentUserId,
            expiresAt,
          })
          .where(eq(workspaceInvites.id, pending.id))
          .returning()
      : await db
          .insert(workspaceInvites)
          .values({
            workspaceId,
            email,
            token: randomBytes(24).toString('hex'),
            roleId: role?.id ?? null,
            customRoleLabel,
            invitedById: currentUserId,
            status: 'pending',
            expiresAt,
          })
          .returning();

    const [inviter] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, currentUserId));
    const roleName = role
      ? customRoleLabel
        ? `${role.name} (${customRoleLabel})`
        : role.name
      : customRoleLabel || 'Member';

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const inviteUrl = `${frontendUrl}/invite/${invite.token}`;

    return {
      invite,
      mail: {
        email,
        inviterName: inviter?.name || 'A teammate',
        workspaceName: workspace.name,
        roleName,
        inviteLink: inviteUrl,
        isNewUser: !existingUser,
      },
    };
  }

  private async deliverWorkspaceInvite(
    mail: Parameters<MailService['sendWorkspaceInvitation']>[0],
  ) {
    try {
      const result = await this.mailService.sendWorkspaceInvitation(mail);
      return (
        result.success &&
        !(result.devMode && process.env.NODE_ENV === 'production')
      );
    } catch {
      console.error('Workspace invitation email could not be sent');
      return false;
    }
  }

  async getInvites(workspaceId: number, userId: number) {
    await this.requireAccess(userId, workspaceId, 'members:invite');

    return this.dbService.db
      .select({
        id: workspaceInvites.id,
        email: workspaceInvites.email,
        // Only callers who may invite see tokens, and only the invited address can redeem one.
        token: workspaceInvites.token,
        roleId: workspaceInvites.roleId,
        customRoleLabel: workspaceInvites.customRoleLabel,
        status: workspaceInvites.status,
        createdAt: workspaceInvites.createdAt,
        expiresAt: workspaceInvites.expiresAt,
        roleName: workspaceRoles.name,
      })
      .from(workspaceInvites)
      .leftJoin(workspaceRoles, eq(workspaceInvites.roleId, workspaceRoles.id))
      .where(eq(workspaceInvites.workspaceId, workspaceId))
      .orderBy(desc(workspaceInvites.createdAt));
  }

  async revokeInvite(workspaceId: number, inviteId: number, userId: number) {
    await this.requireAccess(userId, workspaceId, 'members:invite');

    const [invite] = await this.dbService.db
      .select()
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.id, inviteId),
          eq(workspaceInvites.workspaceId, workspaceId),
        ),
      );

    if (!invite) {
      throw new NotFoundException('Invitation not found');
    }
    if (invite.status !== 'pending') {
      throw new BadRequestException(`Invitation is already ${invite.status}`);
    }

    const [updated] = await this.dbService.db
      .update(workspaceInvites)
      .set({ status: 'revoked' })
      .where(
        and(
          eq(workspaceInvites.id, inviteId),
          eq(workspaceInvites.workspaceId, workspaceId),
          eq(workspaceInvites.status, 'pending'),
        ),
      )
      .returning();
    if (!updated)
      throw new BadRequestException('Invitation is no longer pending');
    return updated;
  }

  /** Joins workspace, role and inviter details onto invitation rows. */
  private inviteDetailsQuery() {
    return this.dbService.db
      .select({
        id: workspaceInvites.id,
        token: workspaceInvites.token,
        email: workspaceInvites.email,
        status: workspaceInvites.status,
        expiresAt: workspaceInvites.expiresAt,
        createdAt: workspaceInvites.createdAt,
        workspaceId: workspaceInvites.workspaceId,
        workspaceName: workspaces.name,
        workspaceSlug: workspaces.slug,
        workspaceLogo: workspaces.logo,
        workspaceLogoFileId: workspaces.logoFileId,
        roleName: workspaceRoles.name,
        customRoleLabel: workspaceInvites.customRoleLabel,
        inviterName: users.name,
      })
      .from(workspaceInvites)
      .innerJoin(workspaces, eq(workspaceInvites.workspaceId, workspaces.id))
      .leftJoin(workspaceRoles, eq(workspaceInvites.roleId, workspaceRoles.id))
      .leftJoin(users, eq(workspaceInvites.invitedById, users.id));
  }

  private effectiveStatus(invite: { status: string; expiresAt: Date }) {
    return invite.status === 'pending' && new Date() > invite.expiresAt
      ? 'expired'
      : invite.status;
  }

  /**
   * What an invitation is for, shown on the invite page before signing in. The token is the
   * secret that was emailed to the invited address, so its holder may see that address (it
   * pre-fills the sign-up form).
   */
  async getInviteSummary(token: string) {
    const [invite] = await this.inviteDetailsQuery().where(
      eq(workspaceInvites.token, token),
    );
    if (!invite) {
      throw new NotFoundException('Invitation not found or invalid');
    }
    return {
      workspaceId: invite.workspaceId,
      workspaceName: invite.workspaceName,
      slug: invite.workspaceSlug,
      logo: invite.workspaceLogo,
      logoFileId: invite.workspaceLogoFileId,
      inviterName: invite.inviterName ?? 'A teammate',
      roleName: invite.customRoleLabel || invite.roleName || 'Member',
      email: maskEmail(invite.email),
      invitedEmail: invite.email,
      status: this.effectiveStatus(invite),
      expiresAt: invite.expiresAt,
    };
  }

  /**
   * Enriches the invite summary with the signed-in account and its workspace membership.
   */
  async getInvitePreview(token: string, userId: number) {
    const [invite] = await this.inviteDetailsQuery().where(
      eq(workspaceInvites.token, token),
    );
    if (!invite) {
      throw new NotFoundException('Invitation not found or invalid');
    }
    const [user] = await this.dbService.db
      .select({ email: users.email, memberId: workspaceMembers.id })
      .from(users)
      .leftJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.userId, users.id),
          eq(workspaceMembers.workspaceId, invite.workspaceId),
          eq(workspaceMembers.status, 'active'),
        ),
      )
      .where(eq(users.id, userId));
    return {
      email: maskEmail(invite.email),
      invitedEmail: invite.email,
      signedInEmail: user?.email,
      isMember: user?.memberId != null,
      status: this.effectiveStatus(invite),
      expiresAt: invite.expiresAt,
      workspaceId: invite.workspaceId,
      workspaceName: invite.workspaceName,
      slug: invite.workspaceSlug,
      logo: invite.workspaceLogo,
      logoFileId: invite.workspaceLogoFileId,
      roleName: invite.roleName,
      customRoleLabel: invite.customRoleLabel,
      inviterName: invite.inviterName,
      emailMatches:
        !!user && normalizeEmail(user.email) === normalizeEmail(invite.email),
    };
  }

  /**
   * Pending invitations for the signed-in user's address. Only verified addresses see them:
   * an unverified account may belong to someone who doesn't own the inbox.
   */
  async getMyInvites(userId: number) {
    const [user] = await this.dbService.db
      .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, userId));
    if (!user?.emailVerifiedAt) {
      return [];
    }
    const rows = await this.inviteDetailsQuery()
      .where(
        and(
          eq(workspaceInvites.email, normalizeEmail(user.email)),
          eq(workspaceInvites.status, 'pending'),
          gt(workspaceInvites.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(workspaceInvites.createdAt));
    return rows.map((invite) => ({
      token: invite.token,
      workspaceId: invite.workspaceId,
      workspaceName: invite.workspaceName,
      roleName: invite.customRoleLabel || invite.roleName || 'Member',
      inviterName: invite.inviterName ?? 'A teammate',
      createdAt: invite.createdAt,
      expiresAt: invite.expiresAt,
    }));
  }

  /** The invited person turns the invitation down. */
  async declineInvite(token: string, userId: number) {
    const [invite] = await this.dbService.db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.token, token));
    if (!invite || invite.status !== 'pending') {
      throw new NotFoundException('Invitation not found or no longer pending');
    }
    await this.dbService.db.transaction(async (tx) => {
      const [user] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (
        !user ||
        normalizeEmail(user.email) !== normalizeEmail(invite.email)
      ) {
        throw new ForbiddenException(
          'This invitation was sent to a different email address',
        );
      }
      const [declined] = await tx
        .update(workspaceInvites)
        .set({ status: 'declined' })
        .where(
          and(
            eq(workspaceInvites.id, invite.id),
            eq(workspaceInvites.status, 'pending'),
            sql`${workspaceInvites.expiresAt} >= clock_timestamp()`,
          ),
        )
        .returning({ id: workspaceInvites.id });
      if (!declined)
        throw new NotFoundException(
          'Invitation not found or no longer pending',
        );
    });
    return { success: true };
  }

  /**
   * Loads an invitation that can still be accepted by `email`, or explains why not. Expired
   * invitations are marked as such.
   */
  async getUsableInvite(token: string, email: string) {
    if (!token) {
      throw new BadRequestException('Invitation token is required');
    }

    const [invite] = await this.dbService.db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.token, token));

    if (!invite) {
      throw new NotFoundException(
        'This invitation link is not valid. Ask for a new invitation.',
      );
    }

    if (invite.status !== 'pending') {
      throw new BadRequestException(
        invite.status === 'revoked'
          ? 'This invitation was cancelled. Ask for a new invitation.'
          : `This invitation has already been ${invite.status}.`,
      );
    }

    if (new Date() > new Date(invite.expiresAt)) {
      await this.dbService.db
        .update(workspaceInvites)
        .set({ status: 'expired' })
        .where(
          and(
            eq(workspaceInvites.id, invite.id),
            eq(workspaceInvites.status, 'pending'),
            sql`${workspaceInvites.expiresAt} < clock_timestamp()`,
          ),
        );
      throw new BadRequestException(
        'This invitation has expired. Ask for a new invitation.',
      );
    }

    if (normalizeEmail(email) !== normalizeEmail(invite.email)) {
      throw new ForbiddenException(
        `This invitation was sent to ${maskEmail(invite.email)}. Use that email address to accept it.`,
      );
    }
    return invite;
  }

  /**
   * Accepts an invitation. Holding the emailed token proves the user can read that inbox, so
   * their address counts as verified from here on.
   */
  async acceptInvite(token: string, userId: number) {
    const [user] = await this.dbService.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const invite = await this.getUsableInvite(token, user.email);

    await this.dbService.db.transaction(async (tx) => {
      // The authenticated address must remain the same through verification and membership creation.
      const [account] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (
        !account ||
        normalizeEmail(account.email) !== normalizeEmail(invite.email)
      ) {
        throw new ForbiddenException(
          'This invitation was sent to a different email address',
        );
      }

      const [accepted] = await tx
        .update(workspaceInvites)
        .set({ status: 'accepted' })
        .where(
          and(
            eq(workspaceInvites.id, invite.id),
            eq(workspaceInvites.status, 'pending'),
            sql`${workspaceInvites.expiresAt} >= clock_timestamp()`,
          ),
        )
        .returning();
      if (!accepted) {
        throw new BadRequestException(
          'This invitation is no longer available.',
        );
      }

      await this.addMemberToWorkspace(
        tx,
        accepted.workspaceId,
        userId,
        accepted.roleId,
        accepted.customRoleLabel,
      );
      await tx
        .update(users)
        .set({
          emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
        })
        .where(eq(users.id, userId));
    });

    return {
      success: true,
      workspaceId: invite.workspaceId,
      message: 'Successfully joined workspace',
    };
  }

  // --- Permission Resolver & Helper ---

  /**
   * Verifies the caller is an active member (or owner) of the workspace and holds every
   * required permission. Throws 403 when the resource has no workspace or access is lacking.
   */
  async requireAccess(
    userId: number,
    workspaceId: number | null | undefined,
    ...required: WorkspacePermission[]
  ): Promise<WorkspaceAccess> {
    if (!workspaceId) {
      throw new ForbiddenException(
        'This resource is not part of a workspace you can access',
      );
    }
    const auth = await this.getUserPermissionsInWorkspace(userId, workspaceId);
    const access: WorkspaceAccess = { id: workspaceId, ...auth };
    if (required.length > 0 && !hasPermission(access, ...required)) {
      throw new ForbiddenException(
        `Insufficient workspace permissions. Required: ${required.join(', ')}`,
      );
    }
    return access;
  }

  /**
   * Resolves the caller's role and permissions in a workspace. Only the workspace owner and
   * active members have access; platform admins manage the platform through /admin instead.
   */
  async getUserPermissionsInWorkspace(userId: number, workspaceId: number) {
    const [member] = await this.dbService.db
      .select({
        ownerId: workspaces.ownerId,
        roleName: workspaceRoles.name,
        customRoleLabel: workspaceMembers.customRoleLabel,
        permissions: workspaceRoles.permissions,
        status: workspaceMembers.status,
      })
      .from(workspaces)
      .leftJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, workspaces.id),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .leftJoin(
        workspaceRoles,
        and(
          eq(workspaceRoles.id, workspaceMembers.roleId),
          eq(workspaceRoles.workspaceId, workspaces.id),
        ),
      )
      .where(eq(workspaces.id, workspaceId));

    if (!member) throw new NotFoundException('Workspace not found');
    const isOwner = member.ownerId === userId;
    if (!isOwner && member.status !== 'active') {
      throw new ForbiddenException('Not an active member of this workspace');
    }

    const permissions: string[] = isOwner
      ? PERMISSION_DEFINITIONS.map((p) => p.key)
      : (member?.permissions as string[]) || [];

    return {
      isOwner,
      role: isOwner ? 'Owner' : member?.roleName || 'Member',
      customRoleLabel:
        member?.customRoleLabel ||
        (isOwner ? 'Workspace Owner' : member?.roleName || 'Member'),
      permissions,
    };
  }

  /**
   * Verifies that every referenced object lives in `workspaceId` (and the assignee is an active
   * member), so ids from another tenant can't be attached to this workspace's data.
   */
  async assertReferencesInWorkspace(
    workspaceId: number,
    refs: {
      projectId?: number | null;
      sprintId?: number | null;
      boardId?: number | null;
      boardListId?: number | null;
      channelId?: string | null;
      assigneeId?: number | null;
      teamId?: number | null;
    },
  ) {
    const db = this.dbService.db;
    const invalid = (what: string) =>
      new BadRequestException(`${what} does not belong to this workspace`);

    if (refs.projectId) {
      const [row] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, refs.projectId),
            eq(projects.workspaceId, workspaceId),
          ),
        );
      if (!row) throw invalid('Project');
    }
    if (refs.sprintId) {
      const [row] = await db
        .select({
          workspaceId: sprints.workspaceId,
          projectWorkspaceId: projects.workspaceId,
        })
        .from(sprints)
        .leftJoin(projects, eq(sprints.projectId, projects.id))
        .where(eq(sprints.id, refs.sprintId));
      if (!row || (row.workspaceId ?? row.projectWorkspaceId) !== workspaceId)
        throw invalid('Sprint');
    }
    if (refs.boardId) {
      const [row] = await db
        .select({ id: boards.id })
        .from(boards)
        .where(
          and(eq(boards.id, refs.boardId), eq(boards.workspaceId, workspaceId)),
        );
      if (!row) throw invalid('Board');
    }
    if (refs.boardListId) {
      const [row] = await db
        .select({
          boardId: boardLists.boardId,
          workspaceId: boards.workspaceId,
        })
        .from(boardLists)
        .innerJoin(boards, eq(boardLists.boardId, boards.id))
        .where(eq(boardLists.id, refs.boardListId));
      if (!row || row.workspaceId !== workspaceId) throw invalid('Board list');
      if (refs.boardId && row.boardId !== refs.boardId) {
        throw new BadRequestException(
          'Board list does not belong to that board',
        );
      }
    }
    if (refs.channelId) {
      const [row] = await db
        .select({ id: channels.id })
        .from(channels)
        .where(
          and(
            eq(channels.id, refs.channelId),
            eq(channels.workspaceId, workspaceId),
          ),
        );
      if (!row) throw invalid('Channel');
    }
    if (refs.teamId) {
      const [row] = await db
        .select({ id: teams.id })
        .from(teams)
        .where(
          and(eq(teams.id, refs.teamId), eq(teams.workspaceId, workspaceId)),
        );
      if (!row) throw invalid('Team');
    }
    if (
      refs.assigneeId &&
      !(await this.isActiveMember(workspaceId, refs.assigneeId))
    ) {
      throw new BadRequestException(
        'Assignee is not a member of this workspace',
      );
    }
  }

  /** Throws unless every user id is an active member of the workspace. */
  async assertMembers(workspaceId: number, userIds: number[]) {
    const requested = [...new Set(userIds)];
    if (requested.length === 0) return;
    const rows = await this.dbService.db
      .select({
        ownerId: workspaces.ownerId,
        memberId: workspaceMembers.userId,
      })
      .from(workspaces)
      .leftJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, workspaces.id),
          eq(workspaceMembers.status, 'active'),
          inArray(workspaceMembers.userId, requested),
        ),
      )
      .where(eq(workspaces.id, workspaceId));
    const validIds = new Set(
      rows.flatMap(({ ownerId, memberId }) => [ownerId, memberId]),
    );
    const invalid = requested.find((id) => !validIds.has(id));
    if (invalid !== undefined) {
      throw new BadRequestException(
        `User ${invalid} is not a member of this workspace`,
      );
    }
  }

  async isActiveMember(workspaceId: number, userId: number): Promise<boolean> {
    try {
      await this.getUserPermissionsInWorkspace(userId, workspaceId);
      return true;
    } catch {
      return false;
    }
  }

  /** Makes sure the workspace's #general channel exists and returns its id. */
  async ensureGeneralChannelFor(workspaceId: number) {
    const ws = await this.getWorkspaceOrThrow(workspaceId);
    return this.ensureGeneralChannel(
      this.dbService.db,
      workspaceId,
      ws.ownerId,
    );
  }

  /** Workspace ids where the user is the owner or an active member. */
  async getAccessibleWorkspaceIds(userId: number): Promise<number[]> {
    const rows = await this.dbService.db
      .select({ id: workspaces.id })
      .from(workspaces)
      .leftJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, workspaces.id),
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.status, 'active'),
        ),
      )
      .where(
        or(eq(workspaces.ownerId, userId), eq(workspaceMembers.userId, userId)),
      );
    return [...new Set(rows.map((r) => r.id))];
  }

  /** Creates a personal default workspace for users who don't belong to any workspace yet. */
  async ensureDefaultWorkspaceForUser(userId: number) {
    const [existing] = await this.dbService.db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId))
      .limit(1);

    if (existing) {
      return;
    }

    await this.dbService.db.transaction(async (tx) => {
      // Serialise concurrent first requests so only one default workspace is created.
      await tx.execute(
        sql`select pg_advisory_xact_lock(${DEFAULT_WORKSPACE_LOCK}, ${userId})`,
      );

      const [again] = await tx
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, userId))
        .limit(1);
      if (again) return;

      const [user] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, userId));
      if (!user) return;

      await this.createWorkspaceRecords(tx, userId, {
        name: user.name
          ? `${user.name.split(' ')[0]}'s Workspace`
          : 'Main Workspace',
        slug: `ws-${userId}-${randomBytes(3).toString('hex')}`,
        description: 'Primary workspace',
        logo: null,
      });
    });
  }

  async seedWorkspaceStarterData(workspaceId: number, userId: number) {
    const channelId = await this.ensureGeneralChannel(
      this.dbService.db,
      workspaceId,
      userId,
    );
    await this.addChannelMember(this.dbService.db, channelId, userId);
  }

  async deleteWorkspace(workspaceId: number, userId: number) {
    const ws = await this.getWorkspaceOrThrow(workspaceId);

    if (ws.ownerId !== userId) {
      throw new ForbiddenException(
        'Only the workspace owner can delete this workspace',
      );
    }

    const storageKeys = await this.dbService.db.transaction((tx) =>
      this.purgeWorkspace(tx, workspaceId),
    );
    await this.storage.deleteObjects(storageKeys);

    // Ensure the owner still has at least one default workspace
    await this.ensureDefaultWorkspaceForUser(userId);

    return { success: true, message: 'Workspace deleted successfully' };
  }

  /** Workspaces owned by the user, with how many other active members each has. */
  async getOwnedWorkspacesWithOtherMembers(userId: number) {
    return this.dbService.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        otherMembers: sql<number>`count(${workspaceMembers.userId})::int`,
      })
      .from(workspaces)
      .leftJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, workspaces.id),
          eq(workspaceMembers.status, 'active'),
          ne(workspaceMembers.userId, userId),
        ),
      )
      .where(eq(workspaces.ownerId, userId))
      .groupBy(workspaces.id);
  }

  /**
   * Deletes a workspace and everything in it. Must run inside a transaction; rows in other
   * workspaces that still reference deleted objects are detached rather than deleted.
   * Returns the storage keys of deleted files so the caller can remove them after commit.
   */
  async purgeWorkspace(tx: DbExecutor, workspaceId: number): Promise<string[]> {
    const ids = async (rows: Promise<{ id: number }[]>) =>
      (await rows).map((r) => r.id);

    const projectIds = await ids(
      tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId)),
    );
    const teamIds = await ids(
      tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.workspaceId, workspaceId)),
    );
    const boardIds = await ids(
      tx
        .select({ id: boards.id })
        .from(boards)
        .where(eq(boards.workspaceId, workspaceId)),
    );
    const sprintIds = await ids(
      tx
        .select({ id: sprints.id })
        .from(sprints)
        .where(
          or(
            eq(sprints.workspaceId, workspaceId),
            inArray(sprints.projectId, projectIds),
          ),
        ),
    );
    const taskIds = await ids(
      tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.workspaceId, workspaceId)),
    );
    const channelIds = (
      await tx
        .select({ id: channels.id })
        .from(channels)
        .where(eq(channels.workspaceId, workspaceId))
    ).map((c) => c.id);
    const boardListIds = await ids(
      tx
        .select({ id: boardLists.id })
        .from(boardLists)
        .where(inArray(boardLists.boardId, boardIds)),
    );

    // Tasks (checklists, comments and activities cascade) and their time logs.
    await tx
      .delete(timeLogs)
      .where(
        or(
          inArray(timeLogs.taskId, taskIds),
          inArray(timeLogs.projectId, projectIds),
        ),
      );
    await tx.delete(tasks).where(inArray(tasks.id, taskIds));

    // Detach rows elsewhere that still point at objects being deleted.
    await tx
      .update(tasks)
      .set({ projectId: null })
      .where(inArray(tasks.projectId, projectIds));
    await tx
      .update(tasks)
      .set({ sprintId: null })
      .where(inArray(tasks.sprintId, sprintIds));
    await tx
      .update(tasks)
      .set({ boardId: null, boardListId: null })
      .where(
        or(
          inArray(tasks.boardId, boardIds),
          inArray(tasks.boardListId, boardListIds),
        ),
      );
    await tx
      .update(tasks)
      .set({ channelId: null })
      .where(inArray(tasks.channelId, channelIds));
    await tx
      .update(boards)
      .set({ projectId: null })
      .where(inArray(boards.projectId, projectIds));
    await tx
      .update(projects)
      .set({ teamId: null })
      .where(inArray(projects.teamId, teamIds));
    await tx
      .update(channels)
      .set({ teamId: null })
      .where(inArray(channels.teamId, teamIds));

    await tx.delete(sprints).where(inArray(sprints.id, sprintIds));
    await tx.delete(boards).where(inArray(boards.id, boardIds)); // lists and members cascade

    await tx
      .delete(documents)
      .where(
        or(
          eq(documents.workspaceId, workspaceId),
          inArray(documents.projectId, projectIds),
        ),
      );
    const deletedFiles = await tx
      .delete(files)
      .where(
        or(
          eq(files.workspaceId, workspaceId),
          inArray(files.projectId, projectIds),
          inArray(files.teamId, teamIds),
        ),
      )
      .returning({ storageKey: files.storageKey });
    await tx
      .delete(meetings)
      .where(
        or(
          eq(meetings.workspaceId, workspaceId),
          inArray(meetings.teamId, teamIds),
        ),
      );
    await tx
      .delete(notifications)
      .where(eq(notifications.workspaceId, workspaceId));
    await tx.delete(reports).where(eq(reports.workspaceId, workspaceId));

    await tx
      .delete(messages)
      .where(
        or(
          inArray(messages.channelId, channelIds),
          inArray(messages.teamId, teamIds),
        ),
      );
    await tx
      .delete(channelMembers)
      .where(inArray(channelMembers.channelId, channelIds));
    await tx.delete(channels).where(inArray(channels.id, channelIds));

    await tx
      .delete(projectMembers)
      .where(inArray(projectMembers.projectId, projectIds));
    await tx.delete(projects).where(inArray(projects.id, projectIds));
    await tx.delete(teamMembers).where(inArray(teamMembers.teamId, teamIds));
    await tx.delete(teams).where(inArray(teams.id, teamIds));

    await tx
      .delete(workspaceInvites)
      .where(eq(workspaceInvites.workspaceId, workspaceId));
    await tx
      .delete(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    await tx
      .delete(workspaceRoles)
      .where(eq(workspaceRoles.workspaceId, workspaceId));
    await tx.delete(workspaces).where(eq(workspaces.id, workspaceId));

    return deletedFiles
      .map((f) => f.storageKey)
      .filter((key): key is string => Boolean(key));
  }
}
