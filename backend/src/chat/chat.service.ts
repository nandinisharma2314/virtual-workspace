import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import {
  messages,
  users,
  channels,
  channelMembers,
  chatReadStates,
  workspaceMembers,
  workspaces,
  workspaceRoles,
  tasks,
  meetings,
  meetingAttendees,
} from '../database/schema.js';
import { eq, desc, inArray, or, and, sql, isNotNull, lt } from 'drizzle-orm';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MailService } from '../mail/mail.service.js';
import { RealtimeService } from '../common/realtime.js';
import {
  WorkspacesService,
  generalChannelId,
} from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';
import {
  CreateChannelDto,
  CreatePersonalGroupDto,
  MAX_MESSAGE_LENGTH,
  UpdateChannelDto,
} from './dto/chat.dto.js';

type ChannelRow = typeof channels.$inferSelect;

export interface ChannelAccess {
  channel: ChannelRow | null;
  /** Workspace the conversation belongs to (null for direct messages). */
  workspaceId: number | null;
  canRead: boolean;
  /** Rename, invite/remove members, moderate messages. */
  canManage: boolean;
}

export interface CallRoomAccess {
  canJoin: boolean;
  canHost: boolean;
}

export interface MessageAttachment {
  name: string;
  url?: string;
  type?: string;
  size?: string | number;
  fileId?: number;
}

const NO_ACCESS: ChannelAccess = {
  channel: null,
  workspaceId: null,
  canRead: false,
  canManage: false,
};
const DEFAULT_MESSAGE_PAGE = 50;
const MAX_MESSAGE_PAGE = 200;
// Attachments are uploaded files (fileId); a direct link is only kept when it is https.
const SAFE_ATTACHMENT_URL = /^https:\/\//i;

function cleanChannelName(name: string) {
  return name.replace(/^#\s*/, '').trim();
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly notificationsService: NotificationsService,
    private readonly workspacesService: WorkspacesService,
    private readonly mailService: MailService,
    private readonly realtime: RealtimeService,
  ) {}


  /** Normalises direct-message ids to dm-<lower>-<higher>; other ids are returned unchanged. */
  getCanonicalDmChannelId(channelId: string, currentUserId?: number): string {
    if (!channelId || !channelId.startsWith('dm-')) return channelId;
    const parts = channelId
      .substring(3)
      .split('-')
      .map(Number)
      .filter((n) => !isNaN(n));
    if (parts.length === 2) {
      return `dm-${Math.min(parts[0], parts[1])}-${Math.max(parts[0], parts[1])}`;
    }
    if (parts.length === 1 && currentUserId) {
      const targetId = parts[0];
      return `dm-${Math.min(currentUserId, targetId)}-${Math.max(currentUserId, targetId)}`;
    }
    return channelId;
  }

  private parseDmParticipants(channelId: string): [number, number] | null {
    const match = /^dm-(\d+)-(\d+)$/.exec(channelId);
    if (!match) return null;
    const a = Number(match[1]);
    const b = Number(match[2]);
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a === b)
      return null;
    return [a, b];
  }

  private async resolveSharedWorkspaceId(
    userA: number,
    userB: number,
    preferredWorkspaceId?: number,
  ): Promise<number | null> {
    const [membershipsA, membershipsB, ownedA, ownedB] = await Promise.all([
      this.dbService.db
        .select({ id: workspaceMembers.workspaceId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.userId, userA),
            eq(workspaceMembers.status, 'active'),
          ),
        ),
      this.dbService.db
        .select({ id: workspaceMembers.workspaceId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.userId, userB),
            eq(workspaceMembers.status, 'active'),
          ),
        ),
      this.dbService.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.ownerId, userA)),
      this.dbService.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.ownerId, userB)),
    ]);

    const setA = new Set([
      ...membershipsA.map((r) => r.id),
      ...ownedA.map((r) => r.id),
    ]);
    const shared = [...membershipsB, ...ownedB]
      .map((r) => r.id)
      .filter((id) => setA.has(id));
    if (shared.length === 0) return null;
    if (preferredWorkspaceId && shared.includes(preferredWorkspaceId)) {
      return preferredWorkspaceId;
    }
    return shared[0];
  }

  private async getWorkspaceRoleLabels(
    workspaceId: number,
    userIds?: number[],
  ): Promise<Map<number, string>> {
    const [ws] = await this.dbService.db
      .select({ ownerId: workspaces.ownerId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);

    const rows = await this.dbService.db
      .select({
        userId: workspaceMembers.userId,
        roleName: workspaceRoles.name,
      })
      .from(workspaceMembers)
      .leftJoin(workspaceRoles, eq(workspaceMembers.roleId, workspaceRoles.id))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.status, 'active'),
          userIds && userIds.length > 0
            ? inArray(workspaceMembers.userId, userIds)
            : undefined,
        ),
      );

    const map = new Map<number, string>();
    if (ws?.ownerId) {
      map.set(ws.ownerId, 'Owner');
    }
    for (const row of rows) {
      const label =
        row.userId === ws?.ownerId ? 'Owner' : row.roleName || 'Member';
      map.set(row.userId, label);
    }
    return map;
  }

  /** People can message each other directly only when they share an active workspace. */
  private async shareWorkspace(userA: number, userB: number): Promise<boolean> {
    return (await this.resolveSharedWorkspaceId(userA, userB)) !== null;
  }

  private async isAcceptedMember(channelId: string, userId: number) {
    const [membership] = await this.dbService.db
      .select({ id: channelMembers.id })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, userId),
          eq(channelMembers.status, 'accepted'),
        ),
      )
      .limit(1);
    return Boolean(membership);
  }

  private async tryWorkspaceAccess(
    userId: number,
    workspaceId: number,
  ): Promise<WorkspaceAccess | null> {
    try {
      return await this.workspacesService.requireAccess(userId, workspaceId);
    } catch {
      return null;
    }
  }

  /**
   * Who may read and manage a conversation:
   * - DMs: the two participants, if they share a workspace.
   * - Workspace channels: active workspace members only; #general is open to all of them,
   *   and other channels/groups are strictly restricted to their creator and accepted members.
   */
  async getChannelAccess(
    channelId: string,
    userId: number,
  ): Promise<ChannelAccess> {
    if (!userId || !channelId) return NO_ACCESS;

    if (channelId.startsWith('dm-')) {
      const participants = this.parseDmParticipants(
        this.getCanonicalDmChannelId(channelId, userId),
      );
      if (!participants || !participants.includes(userId)) return NO_ACCESS;
      const otherId =
        participants[0] === userId ? participants[1] : participants[0];
      const canRead = await this.shareWorkspace(userId, otherId);
      return { channel: null, workspaceId: null, canRead, canManage: false };
    }

    const [channel] = await this.dbService.db
      .select()
      .from(channels)
      .where(eq(channels.id, channelId))
      .limit(1);
    if (!channel) return NO_ACCESS;

    const isCreator = channel.creatorId === userId;

    if (!channel.workspaceId) {
      // Workspace-less channels are visible to their creator and accepted members.
      const canRead =
        isCreator || (await this.isAcceptedMember(channel.id, userId));
      return { channel, workspaceId: null, canRead, canManage: isCreator };
    }

    const access = await this.tryWorkspaceAccess(userId, channel.workspaceId);
    if (!access) return NO_ACCESS;

    const isGeneral = channel.id === generalChannelId(channel.workspaceId);
    const canRead =
      isGeneral ||
      isCreator ||
      (await this.isAcceptedMember(channel.id, userId));

    return {
      channel,
      workspaceId: channel.workspaceId,
      canRead,
      canManage:
        canRead &&
        this.canManageWorkspaceChannel(channel, userId, access, isGeneral),
    };
  }

  private canManageWorkspaceChannel(
    channel: Pick<typeof channels.$inferSelect, 'creatorId' | 'teamId'>,
    userId: number,
    access: WorkspaceAccess,
    isGeneral: boolean,
  ) {
    const managesWorkspace = hasPermission(access, 'workspace:manage');
    if (isGeneral) return managesWorkspace;
    if (channel.teamId !== null)
      return managesWorkspace || hasPermission(access, 'teams:manage');
    return channel.creatorId === userId;
  }

  async checkChannelAccess(
    channelId: string,
    userId?: number,
  ): Promise<boolean> {
    if (!userId) return false;
    return (await this.getChannelAccess(channelId, userId)).canRead;
  }

  private async requireChannelAccess(
    channelId: string,
    userId: number,
    manage = false,
  ) {
    const access = await this.getChannelAccess(channelId, userId);
    if (!access.canRead) {
      throw new NotFoundException('Channel not found');
    }
    if (manage && !access.canManage) {
      throw new ForbiddenException(
        'Only the channel creator or a workspace admin can do this.',
      );
    }
    return access;
  }

  /** Access to a call room: a channel/DM id, or meeting_<id> for scheduled meetings. */
  async getCallRoomAccess(
    roomId: string,
    userId: number,
  ): Promise<CallRoomAccess> {
    const meetingMatch = /^meeting_(\d+)$/.exec(roomId);
    if (!meetingMatch) {
      const access = await this.getChannelAccess(roomId, userId);
      return { canJoin: access.canRead, canHost: access.canManage };
    }

    const [meeting] = await this.dbService.db
      .select()
      .from(meetings)
      .where(eq(meetings.id, Number(meetingMatch[1])))
      .limit(1);
    if (!meeting) return { canJoin: false, canHost: false };

    const isOrganizer = meeting.organizerId === userId;
    const workspaceAccess = meeting.workspaceId
      ? await this.tryWorkspaceAccess(userId, meeting.workspaceId)
      : null;
    // Same people who can see the meeting: organizer, invitees and workspace admins.
    let canJoin =
      isOrganizer ||
      Boolean(
        workspaceAccess && hasPermission(workspaceAccess, 'workspace:manage'),
      );
    if (!canJoin && (workspaceAccess || !meeting.workspaceId)) {
      const [attendee] = await this.dbService.db
        .select({ id: meetingAttendees.id })
        .from(meetingAttendees)
        .where(
          and(
            eq(meetingAttendees.meetingId, meeting.id),
            eq(meetingAttendees.userId, userId),
          ),
        )
        .limit(1);
      canJoin = Boolean(attendee);
    }
    const canHost =
      canJoin &&
      (isOrganizer ||
        Boolean(
          workspaceAccess && hasPermission(workspaceAccess, 'meetings:manage'),
        ));
    return { canJoin, canHost };
  }


  private mapMessage(m: {
    id: number;
    content: string;
    channelId: string | null;
    createdAt: Date;
    senderId: number | null;
    senderName: string | null;
    senderAvatar: string | null;
    parentId: number | null;
    reactions: unknown;
    isEdited: boolean;
    attachments: unknown;
  }) {
    const attachments = Array.isArray(m.attachments) ? m.attachments : [];
    return {
      id: m.id.toString(),
      text: m.content,
      senderId: m.senderId,
      senderName: m.senderName || 'Deleted user',
      senderPerson: m.senderName?.split(' ')[0].toLowerCase() || 'unknown',
      senderAvatar: m.senderAvatar || undefined,
      // Clients format this in the viewer's own time zone.
      createdAt: new Date(m.createdAt).toISOString(),
      channelId: m.channelId,
      parentId: m.parentId?.toString(),
      reactions: (m.reactions as Record<string, number[]>) || {},
      isEdited: m.isEdited,
      attachment:
        (attachments[0] as MessageAttachment | undefined) ?? undefined,
    };
  }

  private messageColumns() {
    return {
      id: messages.id,
      content: messages.content,
      channelId: messages.channelId,
      createdAt: messages.createdAt,
      senderId: messages.senderId,
      senderName: users.name,
      senderAvatar: users.avatar,
      parentId: messages.parentId,
      reactions: messages.reactions,
      isEdited: messages.isEdited,
      attachments: messages.attachments,
    };
  }

  /** Returns the newest messages (oldest first). Pass `before` (a message id) to page backwards. */
  async getMessagesByChannel(
    channelId: string,
    userId: number,
    options: { before?: number; limit?: number } = {},
  ) {
    const canonicalChannelId = this.getCanonicalDmChannelId(channelId, userId);
    await this.requireChannelAccess(canonicalChannelId, userId);

    // Read both participant-ID orders for direct messages.
    const channelIds = [canonicalChannelId];
    const participants = this.parseDmParticipants(canonicalChannelId);
    if (participants) {
      channelIds.push(`dm-${participants[1]}-${participants[0]}`);
    }

    const limit = Math.min(
      Math.max(options.limit || DEFAULT_MESSAGE_PAGE, 1),
      MAX_MESSAGE_PAGE,
    );
    const rows = await this.dbService.db
      .select(this.messageColumns())
      .from(messages)
      .leftJoin(users, eq(messages.senderId, users.id))
      .where(
        and(
          inArray(messages.channelId, channelIds),
          options.before ? lt(messages.id, options.before) : undefined,
        ),
      )
      .orderBy(desc(messages.id))
      .limit(limit);

    return rows.reverse().map((m) => this.mapMessage(m));
  }

  private sanitizeAttachment(input: unknown): MessageAttachment | null {
    if (!input || typeof input !== 'object') return null;
    const raw = input as Record<string, unknown>;

    const fileId = Number(raw.fileId);
    const hasFile = Number.isInteger(fileId) && fileId > 0;
    const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : '';
    const url = SAFE_ATTACHMENT_URL.test(rawUrl) ? rawUrl : '';
    if (!hasFile && !url) {
      throw new BadRequestException(
        'Attachments must be uploaded before they are sent',
      );
    }

    return {
      name:
        typeof raw.name === 'string' && raw.name.trim()
          ? raw.name.trim().slice(0, 255)
          : 'attachment',
      ...(url ? { url } : {}),
      ...(typeof raw.type === 'string' ? { type: raw.type.slice(0, 100) } : {}),
      ...(typeof raw.size === 'string' || typeof raw.size === 'number'
        ? {
            size:
              typeof raw.size === 'string' ? raw.size.slice(0, 50) : raw.size,
          }
        : {}),
      ...(hasFile ? { fileId } : {}),
    };
  }

  async saveMessage(
    userId: number,
    content: string,
    channelId: string,
    parentId?: number,
    attachment?: unknown,
  ) {
    if (!channelId) {
      throw new BadRequestException('channelId is required');
    }
    const canonicalChannelId = this.getCanonicalDmChannelId(channelId, userId);
    const access = await this.getChannelAccess(canonicalChannelId, userId);
    if (!access.canRead) {
      throw new ForbiddenException('You cannot post in this channel');
    }

    const text = typeof content === 'string' ? content : '';
    const cleanAttachment = this.sanitizeAttachment(attachment);
    if (!text.trim() && !cleanAttachment) {
      throw new BadRequestException('Message is empty');
    }
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new BadRequestException(
        `Messages are limited to ${MAX_MESSAGE_LENGTH} characters`,
      );
    }

    if (parentId) {
      const [parent] = await this.dbService.db
        .select({ channelId: messages.channelId })
        .from(messages)
        .where(eq(messages.id, parentId));
      if (!parent || parent.channelId !== canonicalChannelId) {
        throw new BadRequestException(
          'Thread parent not found in this channel',
        );
      }
    }

    const [saved] = await this.dbService.db
      .insert(messages)
      .values({
        content: text,
        senderId: userId,
        channelId: canonicalChannelId,
        parentId: parentId || null,
        attachments: cleanAttachment ? [cleanAttachment] : null,
      })
      .returning();

    const [user] = await this.dbService.db
      .select({ name: users.name, avatar: users.avatar })
      .from(users)
      .where(eq(users.id, userId));

    return this.mapMessage({
      ...saved,
      senderName: user?.name ?? null,
      senderAvatar: user?.avatar ?? null,
    });
  }

  private async getMessageOrThrow(messageId: number) {
    const [msg] = await this.dbService.db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId));
    if (!msg || !msg.channelId)
      throw new NotFoundException('Message not found');
    return msg as typeof msg & { channelId: string };
  }

  /** Only the author can edit a message. */
  async editMessage(messageId: number, userId: number, newContent: string) {
    const msg = await this.getMessageOrThrow(messageId);
    await this.requireChannelAccess(msg.channelId, userId);
    if (msg.senderId !== userId) {
      throw new ForbiddenException('You cannot edit this message');
    }
    if (
      typeof newContent !== 'string' ||
      !newContent.trim() ||
      newContent.length > MAX_MESSAGE_LENGTH
    ) {
      throw new BadRequestException('Message text is required');
    }

    const [updated] = await this.dbService.db
      .update(messages)
      .set({ content: newContent, isEdited: true, updatedAt: new Date() })
      .where(eq(messages.id, messageId))
      .returning();

    return {
      id: updated.id.toString(),
      text: updated.content,
      isEdited: updated.isEdited,
      channelId: msg.channelId,
    };
  }

  /** Authors can delete their messages; channel managers can delete any message. Replies go too. */
  async deleteMessage(messageId: number, userId: number) {
    const msg = await this.getMessageOrThrow(messageId);
    const access = await this.requireChannelAccess(msg.channelId, userId);
    if (msg.senderId !== userId && !access.canManage) {
      throw new ForbiddenException('You cannot delete this message');
    }

    await this.dbService.db
      .delete(messages)
      .where(or(eq(messages.id, messageId), eq(messages.parentId, messageId)));
    return { success: true, channelId: msg.channelId };
  }

  /** Toggles the caller's reaction; the row is locked so concurrent reactions aren't lost. */
  async addReaction(messageId: number, userId: number, emoji: string) {
    const msg = await this.getMessageOrThrow(messageId);
    await this.requireChannelAccess(msg.channelId, userId);
    if (typeof emoji !== 'string' || !emoji.trim() || emoji.length > 32) {
      throw new BadRequestException('Invalid reaction');
    }

    const reactions = await this.dbService.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ reactions: messages.reactions })
        .from(messages)
        .where(eq(messages.id, messageId))
        .for('update');
      const current: Record<string, number[]> =
        (locked?.reactions as Record<string, number[]>) || {};

      if (current[emoji]?.includes(userId)) {
        current[emoji] = current[emoji].filter((id) => id !== userId);
        if (current[emoji].length === 0) delete current[emoji];
      } else {
        current[emoji] = [...(current[emoji] || []), userId];
      }

      await tx
        .update(messages)
        .set({ reactions: current })
        .where(eq(messages.id, messageId));
      return current;
    });

    return { reactions, channelId: msg.channelId };
  }


  async getChannelsForUser(userId: number, workspaceId?: number) {
    if (!workspaceId) return [];
    const access = await this.workspacesService.requireAccess(
      userId,
      workspaceId,
    );
    const generalId =
      await this.workspacesService.ensureGeneralChannelFor(workspaceId);

    const myChannels = this.dbService.db
      .select({ id: channelMembers.channelId })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.userId, userId),
          eq(channelMembers.status, 'accepted'),
        ),
      );

    const latestMessage = this.dbService.db
      .select({
        content: messages.content,
        createdAt: messages.createdAt,
        senderName: users.name,
        senderAvatar: users.avatar,
      })
      .from(messages)
      .leftJoin(users, eq(messages.senderId, users.id))
      .where(eq(messages.channelId, channels.id))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1)
      .as('latest_message');

    const visible = await this.dbService.db
      .select({
        id: channels.id,
        name: channels.name,
        description: channels.description,
        creatorId: channels.creatorId,
        teamId: channels.teamId,
        bgGradient: channels.bgGradient,
        isTemplate: channels.isTemplate,
        isPrivate: channels.isPrivate,
        createdAt: channels.createdAt,
        latestMessage: {
          content: latestMessage.content,
          createdAt: latestMessage.createdAt,
          senderName: latestMessage.senderName,
          senderAvatar: latestMessage.senderAvatar,
        },
      })
      .from(channels)
      .leftJoinLateral(latestMessage, sql`true`)
      .where(
        and(
          eq(channels.workspaceId, workspaceId),
          or(
            eq(channels.id, generalId),
            eq(channels.creatorId, userId),
            inArray(channels.id, myChannels),
          ),
        ),
      )
      .orderBy(desc(channels.createdAt));

    if (visible.length === 0) return [];
    const channelIds = visible.map((c) => c.id);

    const memberCounts = await this.dbService.db
      .select({
        channelId: channelMembers.channelId,
        count: sql<number>`count(*)::int`,
      })
      .from(channelMembers)
      .where(
        and(
          inArray(channelMembers.channelId, channelIds),
          eq(channelMembers.status, 'accepted'),
        ),
      )
      .groupBy(channelMembers.channelId);
    const countByChannel = new Map(
      memberCounts.map((r) => [r.channelId, r.count]),
    );

    const [workspaceCount] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.status, 'active'),
        ),
      );

    const unreadByChannel = await this.countUnread(userId, channelIds);

    return visible.map(({ latestMessage: last, teamId, ...c }) => {
      return {
        ...c,
        isGeneral: c.id === generalId,
        canInvite:
          c.id !== generalId &&
          this.canManageWorkspaceChannel(
            { ...c, teamId },
            userId,
            access,
            false,
          ),
        membersCount:
          c.id === generalId
            ? (workspaceCount?.count ?? 1)
            : Math.max(countByChannel.get(c.id) ?? 0, 1),
        latestMessage: last
          ? {
              text: last.content,
              senderName: last.senderName || 'Deleted user',
              senderAvatar: last.senderAvatar,
              createdAt: new Date(last.createdAt).toISOString(),
            }
          : null,
        unreadCount: unreadByChannel.get(c.id) ?? 0,
      };
    });
  }

  /**
   * Messages from others since the user last read each conversation. Without a read marker,
   * counting starts when they joined; conversations they never joined count as read.
   */
  private async countUnread(
    userId: number,
    channelIds: string[],
    { fromStart = false }: { fromStart?: boolean } = {},
  ) {
    if (channelIds.length === 0) return new Map<string, number>();
    const since = fromStart
      ? sql`coalesce(${chatReadStates.lastReadAt}, 'epoch'::timestamptz)`
      : sql`coalesce(${chatReadStates.lastReadAt}, ${channelMembers.createdAt})`;
    const rows = await this.dbService.db
      .select({
        channelId: messages.channelId,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .leftJoin(
        chatReadStates,
        and(
          eq(chatReadStates.channelId, messages.channelId),
          eq(chatReadStates.userId, userId),
        ),
      )
      .leftJoin(
        channelMembers,
        and(
          eq(channelMembers.channelId, messages.channelId),
          eq(channelMembers.userId, userId),
          eq(channelMembers.status, 'accepted'),
        ),
      )
      .where(
        and(
          inArray(messages.channelId, channelIds),
          sql`${messages.senderId} is distinct from ${userId}`,
          sql`${messages.createdAt} > ${since}`,
        ),
      )
      .groupBy(messages.channelId);
    return new Map(rows.map((r) => [r.channelId as string, r.count]));
  }

  /** Records that the user has read a conversation up to now. */
  async markRead(channelId: string, userId: number) {
    const canonicalChannelId = this.getCanonicalDmChannelId(channelId, userId);
    await this.requireChannelAccess(canonicalChannelId, userId);
    const now = new Date();
    await this.dbService.db
      .insert(chatReadStates)
      .values({ userId, channelId: canonicalChannelId, lastReadAt: now })
      .onConflictDoUpdate({
        target: [chatReadStates.userId, chatReadStates.channelId],
        set: { lastReadAt: now },
      });
    return { channelId: canonicalChannelId, lastReadAt: now.toISOString() };
  }

  /**
   * Tells everyone in a conversation about a new message, including people who don't have it
   * open (for unread badges). Direct messages to someone who is offline also become a
   * notification, so they see it next time they sign in.
   */
  async announceMessage(message: {
    id: string;
    text: string;
    channelId: string | null;
    senderId: number | null;
    senderName: string;
    parentId?: string;
    createdAt: string;
    attachment?: MessageAttachment;
  }) {
    if (!message.channelId || !message.senderId) return;
    const recipients = await this.getConversationRecipients(
      message.channelId,
      message.senderId,
    );
    if (recipients.userIds.length === 0) return;

    const preview = message.text.trim()
      ? message.text.trim().slice(0, 120)
      : message.attachment
        ? `Sent ${message.attachment.name}`
        : '';
    const displayChannelName =
      recipients.channelName === 'general'
        ? 'Common Group'
        : recipients.channelName
          ? `#${recipients.channelName}`
          : 'a channel';

    this.realtime.emitToUsers(recipients.userIds, 'conversation_activity', {
      channelId: message.channelId,
      messageId: message.id,
      senderId: message.senderId,
      senderName: message.senderName,
      isDirect: recipients.isDirect,
      channelName: recipients.channelName,
      workspaceId: recipients.workspaceId,
      isThreadReply: Boolean(message.parentId),
      preview,
      createdAt: message.createdAt,
    });

    const snippet = preview.slice(0, 80);
    for (const userId of recipients.userIds) {
      if (await this.realtime.isUserInRoom(message.channelId, userId)) {
        continue;
      }
      if (recipients.isDirect) {
        await this.notificationsService.createNotification(
          userId,
          snippet
            ? `${message.senderName} sent you a message: "${snippet}"`
            : `${message.senderName} sent you a message`,
          'message',
          null,
        );
      } else {
        await this.notificationsService.createNotification(
          userId,
          snippet
            ? `${message.senderName} in ${displayChannelName}: "${snippet}"`
            : `${message.senderName} sent a message in ${displayChannelName}`,
          'channel_message',
          recipients.workspaceId,
        );
      }
    }
  }

  /**
   * Who should hear about a new message, besides the people looking at the conversation:
   * the other DM participant, every member of #general, or a channel's members.
   */
  async getConversationRecipients(channelId: string, senderId: number) {
    const participants = this.parseDmParticipants(channelId);
    if (participants) {
      return {
        userIds: participants.filter((id) => id !== senderId),
        workspaceId: null as number | null,
        isDirect: true,
        channelName: null as string | null,
      };
    }

    const [channel] = await this.dbService.db
      .select()
      .from(channels)
      .where(eq(channels.id, channelId))
      .limit(1);
    if (!channel?.workspaceId) {
      return {
        userIds: [],
        workspaceId: null,
        isDirect: false,
        channelName: null,
      };
    }

    const rows =
      channel.id === generalChannelId(channel.workspaceId)
        ? await this.dbService.db
            .select({ userId: workspaceMembers.userId })
            .from(workspaceMembers)
            .where(
              and(
                eq(workspaceMembers.workspaceId, channel.workspaceId),
                eq(workspaceMembers.status, 'active'),
              ),
            )
        : await this.dbService.db
            .select({ userId: channelMembers.userId })
            .from(channelMembers)
            .where(
              and(
                eq(channelMembers.channelId, channel.id),
                eq(channelMembers.status, 'accepted'),
              ),
            );
    const userIds = new Set(rows.map((r) => r.userId));
    if (channel.creatorId) userIds.add(channel.creatorId);
    userIds.delete(senderId);
    return {
      userIds: [...userIds],
      workspaceId: channel.workspaceId,
      isDirect: false,
      channelName: cleanChannelName(channel.name),
    };
  }

  private async addOrUpdateMembership(
    channelId: string,
    userId: number,
    status: 'accepted' | 'pending',
    addedById: number,
  ) {
    const [existing] = await this.dbService.db
      .select({ id: channelMembers.id, status: channelMembers.status })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, userId),
        ),
      );

    if (!existing) {
      await this.dbService.db
        .insert(channelMembers)
        .values({ channelId, userId, addedById, status });
    } else if (existing.status !== 'accepted') {
      await this.dbService.db
        .update(channelMembers)
        .set({ status, addedById })
        .where(eq(channelMembers.id, existing.id));
    }
  }

  async createChannel(
    creatorId: number,
    workspaceId: number | undefined,
    dto: CreateChannelDto,
  ) {
    if (!workspaceId) {
      throw new BadRequestException(
        'Workspace context (x-workspace-id header) is required',
      );
    }
    await this.workspacesService.requireAccess(
      creatorId,
      workspaceId,
      'channels:create',
    );

    const cleanName = cleanChannelName(dto.name);
    if (!cleanName) {
      throw new BadRequestException('Channel name is required');
    }
    const baseSlug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'channel';

    const gradients = [
      'from-indigo-600 via-indigo-700 to-purple-800',
      'from-indigo-600 via-purple-600 to-violet-700',
      'from-purple-700 via-violet-600 to-indigo-800',
      'from-slate-800 via-indigo-900 to-purple-900',
      'from-blue-600 via-indigo-600 to-violet-700',
      'from-indigo-700 via-purple-700 to-pink-700',
    ];
    const gradient =
      dto.bgGradient || gradients[Math.floor(Math.random() * gradients.length)];

    // Channel ids are global; retry with a random suffix when the slug is taken.
    let channelId = `c-${baseSlug}`;
    for (let attempt = 0; ; attempt++) {
      const inserted = await this.dbService.db
        .insert(channels)
        .values({
          id: channelId,
          name: cleanName,
          description: dto.description?.trim() || '',
          creatorId,
          workspaceId,
          bgGradient: gradient,
          // Only #general is open to the whole workspace; other channels are members-only.
          isPrivate: true,
          isTemplate: false,
        })
        .onConflictDoNothing()
        .returning({ id: channels.id });
      if (inserted.length > 0) break;
      if (attempt >= 5)
        throw new BadRequestException(
          'Could not create the channel, please try again',
        );
      channelId = `c-${baseSlug}-${Math.random().toString(36).substring(2, 8)}`;
    }

    // Creator is always the first member
    await this.addOrUpdateMembership(
      channelId,
      creatorId,
      'accepted',
      creatorId,
    );

    const failedInvites: { email: string; reason: string }[] = [];
    for (const email of dto.memberEmails ?? []) {
      try {
        await this.addMemberByEmail(channelId, email, creatorId);
      } catch (err) {
        failedInvites.push({
          email,
          reason:
            err instanceof Error ? err.message : 'Could not invite this person',
        });
      }
    }

    const [memberCount] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.status, 'accepted'),
        ),
      );

    return {
      id: channelId,
      name: cleanName,
      description: dto.description?.trim() || '',
      creatorId,
      teamId: null,
      bgGradient: gradient,
      isPrivate: true,
      isGeneral: false,
      membersCount: memberCount?.count ?? 1,
      failedInvites,
    };
  }

  /**
   * Lets any two (or more) workspace teammates in a personal chat create a private group
   * by adding another teammate.
   */
  async createPersonalGroup(
    creatorId: number,
    workspaceId: number | undefined,
    dto: CreatePersonalGroupDto,
  ) {
    if (!workspaceId) {
      throw new BadRequestException(
        'Workspace context (x-workspace-id header) is required',
      );
    }
    await this.workspacesService.requireAccess(creatorId, workspaceId);

    const uniqueOtherIds = Array.from(
      new Set(dto.participantIds.filter((id) => id !== creatorId)),
    );
    if (uniqueOtherIds.length < 2) {
      throw new BadRequestException(
        'Select at least two teammates to create a group chat',
      );
    }

    const allIds = [creatorId, ...uniqueOtherIds];
    const [memberRows, [ws], userRows] = await Promise.all([
      this.dbService.db
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.status, 'active'),
            inArray(workspaceMembers.userId, allIds),
          ),
        ),
      this.dbService.db
        .select({ ownerId: workspaces.ownerId })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .limit(1),
      this.dbService.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, allIds)),
    ]);

    const validMemberIds = new Set(memberRows.map((r) => r.userId));
    if (ws?.ownerId) validMemberIds.add(ws.ownerId);
    const invalidId = uniqueOtherIds.find((id) => !validMemberIds.has(id));
    if (invalidId) {
      throw new BadRequestException(
        'All group members must belong to this workspace',
      );
    }

    const nameMap = new Map(userRows.map((u) => [u.id, u.name]));
    const providedName = dto.name ? cleanChannelName(dto.name) : '';
    const autoName = allIds
      .map((id) => (nameMap.get(id) || '').split(' ')[0])
      .filter(Boolean)
      .slice(0, 3)
      .join(', ');
    const finalName = (providedName || autoName || 'Group Chat').slice(0, 80);
    const baseSlug =
      finalName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'group';

    let channelId = `c-${baseSlug}-${Math.random().toString(36).substring(2, 8)}`;
    for (let attempt = 0; ; attempt++) {
      const inserted = await this.dbService.db
        .insert(channels)
        .values({
          id: channelId,
          name: finalName,
          description: 'Personal group chat',
          creatorId,
          workspaceId,
          teamId: null,
          isPrivate: true,
          isTemplate: false,
        })
        .onConflictDoNothing()
        .returning({ id: channels.id });
      if (inserted.length > 0) break;
      if (attempt >= 5) {
        throw new BadRequestException('Could not create the group chat');
      }
      channelId = `c-${baseSlug}-${Math.random().toString(36).substring(2, 8)}`;
    }

    for (const memberId of allIds) {
      await this.addOrUpdateMembership(
        channelId,
        memberId,
        'accepted',
        creatorId,
      );
    }

    return {
      id: channelId,
      name: finalName,
      description: 'Personal group chat',
      creatorId,
      teamId: null,
      isPrivate: true,
      isGeneral: false,
      membersCount: allIds.length,
    };
  }

  /**
   * Invites a workspace member to a channel. People outside the workspace get a workspace
   * invitation instead (if the inviter may invite members); the response never reveals whether
   * an email is registered elsewhere on the platform.
   */
  async addMemberByEmail(
    channelId: string,
    email: string,
    inviterId: number,
    workspaceMembersOnly = false,
  ) {
    const access = await this.requireChannelAccess(channelId, inviterId, true);
    const channel = access.channel;
    if (!channel || !access.workspaceId) {
      throw new BadRequestException(
        'Members can only be added to workspace channels',
      );
    }
    if (channel.id === generalChannelId(access.workspaceId)) {
      throw new BadRequestException(
        'Everyone in the workspace is already in #general',
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${cleanEmail}`)
      .limit(1);

    const [inviter] = await this.dbService.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, inviterId));
    const inviterName = inviter?.name || 'A team member';
    const channelDisplayName = cleanChannelName(channel.name);

    const isWorkspaceMember = user
      ? await this.workspacesService.isActiveMember(access.workspaceId, user.id)
      : false;

    if (!user || !isWorkspaceMember) {
      if (workspaceMembersOnly)
        throw new BadRequestException(
          'Invite this person to the workspace before adding them to a channel.',
        );
      const workspaceAccess = await this.workspacesService.requireAccess(
        inviterId,
        access.workspaceId,
      );
      if (!hasPermission(workspaceAccess, 'members:invite')) {
        throw new BadRequestException(
          'This person is not a member of the workspace. Ask a workspace admin to invite them first.',
        );
      }
      await this.workspacesService.inviteMember(access.workspaceId, inviterId, {
        email: cleanEmail,
      });
      if (
        !user ||
        !(await this.workspacesService.isActiveMember(
          access.workspaceId,
          user.id,
        ))
      ) {
        return {
          success: true,
          message: `An invitation to join the workspace was sent to ${cleanEmail}. Add them to #${channelDisplayName} once they have joined.`,
        };
      }
    }

    // user is a workspace member from here on
    const member = user;
    if (await this.isAcceptedMember(channelId, member.id)) {
      return {
        success: false,
        message: `${member.name} is already a member of this channel.`,
      };
    }

    await this.addOrUpdateMembership(
      channelId,
      member.id,
      'pending',
      inviterId,
    );

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    this.mailService
      .sendChannelInvitation({
        email: member.email,
        recipientName: member.name,
        inviterName,
        channelName: channelDisplayName,
        channelDescription: channel.description || undefined,
        acceptUrl: `${frontendUrl}/chat?acceptChannel=${encodeURIComponent(channelId)}`,
        declineUrl: `${frontendUrl}/chat?declineChannel=${encodeURIComponent(channelId)}`,
      })
      .catch((err) =>
        this.logger.error(
          `Failed to send channel invitation to ${member.email}`,
          err,
        ),
      );

    await this.notificationsService.createNotification(
      member.id,
      `${inviterName} invited you to join #${channelDisplayName}`,
      'channel_invite',
      access.workspaceId,
    );

    return {
      success: true,
      message: `Invitation sent to ${member.name}`,
      user: {
        id: member.id,
        name: member.name,
        role: member.role,
        avatar: member.avatar,
        email: member.email,
        status: 'pending',
      },
    };
  }

  async getPendingInvitations(userId: number) {
    const myWorkspaces =
      await this.workspacesService.getAccessibleWorkspaceIds(userId);

    const invites = await this.dbService.db
      .select({
        membershipId: channelMembers.id,
        channelId: channelMembers.channelId,
        channelName: channels.name,
        channelDescription: channels.description,
        bgGradient: channels.bgGradient,
        workspaceId: channels.workspaceId,
        invitedAt: channelMembers.createdAt,
        inviterName: users.name,
        inviterAvatar: users.avatar,
      })
      .from(channelMembers)
      .innerJoin(channels, eq(channelMembers.channelId, channels.id))
      .leftJoin(users, eq(channelMembers.addedById, users.id))
      .where(
        and(
          eq(channelMembers.userId, userId),
          eq(channelMembers.status, 'pending'),
          inArray(channels.workspaceId, myWorkspaces),
        ),
      )
      .orderBy(desc(channelMembers.createdAt));

    return invites.map((inv) => ({
      membershipId: inv.membershipId,
      channelId: inv.channelId,
      channelName: inv.channelName.startsWith('#')
        ? inv.channelName
        : `# ${inv.channelName}`,
      description: inv.channelDescription,
      bgGradient: inv.bgGradient,
      workspaceId: inv.workspaceId,
      invitedAt: inv.invitedAt,
      inviterName: inv.inviterName || 'A teammate',
      inviterAvatar: inv.inviterAvatar,
    }));
  }

  private async getPendingMembership(channelId: string, userId: number) {
    const [membership] = await this.dbService.db
      .select()
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, userId),
        ),
      );
    if (!membership) {
      throw new NotFoundException('Invitation not found.');
    }
    return membership;
  }

  async acceptInvitation(channelId: string, userId: number) {
    const membership = await this.getPendingMembership(channelId, userId);
    if (membership.status === 'accepted') {
      return {
        success: true,
        message: 'You are already a member of this channel.',
        channelId,
      };
    }

    const [channel] = await this.dbService.db
      .select()
      .from(channels)
      .where(eq(channels.id, channelId));
    if (
      !channel?.workspaceId ||
      !(await this.workspacesService.isActiveMember(
        channel.workspaceId,
        userId,
      ))
    ) {
      throw new ForbiddenException(
        'You are no longer a member of this workspace.',
      );
    }

    await this.dbService.db
      .update(channelMembers)
      .set({ status: 'accepted' })
      .where(eq(channelMembers.id, membership.id));

    const [user] = await this.dbService.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId));
    if (user) {
      await this.saveMessage(
        userId,
        `${user.name} accepted the invitation and joined #${cleanChannelName(channel.name)}.`,
        channelId,
      );
    }

    return {
      success: true,
      message: 'Invitation accepted successfully.',
      channelId,
    };
  }

  async declineInvitation(channelId: string, userId: number) {
    const membership = await this.getPendingMembership(channelId, userId);
    if (membership.status !== 'pending') {
      throw new BadRequestException(
        'There is no pending invitation for this channel.',
      );
    }

    await this.dbService.db
      .delete(channelMembers)
      .where(eq(channelMembers.id, membership.id));

    return { success: true, message: 'Invitation declined.' };
  }

  async leaveChannel(channelId: string, userId: number) {
    const access = await this.requireChannelAccess(channelId, userId);
    if (!access.channel) {
      throw new BadRequestException('Direct messages cannot be left');
    }
    if (
      access.workspaceId &&
      access.channel.id === generalChannelId(access.workspaceId)
    ) {
      throw new BadRequestException('You cannot leave #general');
    }
    if (access.channel.creatorId === userId) {
      throw new BadRequestException(
        'Channel creators cannot leave their own channel',
      );
    }

    const removed = await this.dbService.db
      .delete(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, userId),
        ),
      )
      .returning({ id: channelMembers.id });
    if (removed.length === 0) {
      throw new BadRequestException('You are not a member of this channel');
    }
    this.realtime.removeFromRoom(userId, [channelId, `call:${channelId}`]);

    const [user] = await this.dbService.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId));
    await this.dbService.db.insert(messages).values({
      content: `${user?.name || 'A member'} left the channel.`,
      senderId: userId,
      channelId,
    });

    return {
      success: true,
      message: `You left #${cleanChannelName(access.channel.name)}.`,
    };
  }

  async removeMember(
    channelId: string,
    targetUserId: number,
    requesterId: number,
  ) {
    const access = await this.requireChannelAccess(
      channelId,
      requesterId,
      true,
    );
    const channel = access.channel!;

    if (targetUserId === requesterId) {
      throw new BadRequestException('Use "Leave channel" to remove yourself.');
    }
    if (
      access.workspaceId &&
      channel.id === generalChannelId(access.workspaceId)
    ) {
      throw new BadRequestException('Members cannot be removed from #general');
    }

    const [targetUser] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.id, targetUserId));
    const removed = await this.dbService.db
      .delete(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, targetUserId),
        ),
      )
      .returning({ id: channelMembers.id });
    if (!targetUser || removed.length === 0) {
      throw new NotFoundException(
        'That person is not a member of this channel.',
      );
    }
    this.realtime.removeFromRoom(targetUserId, [
      channelId,
      `call:${channelId}`,
    ]);

    const [requester] = await this.dbService.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, requesterId));
    const requesterName = requester?.name || 'A channel admin';

    await this.notificationsService.createNotification(
      targetUserId,
      `You were removed from #${cleanChannelName(channel.name)} by ${requesterName}.`,
      'channel_removal',
      access.workspaceId,
    );

    await this.saveMessage(
      requesterId,
      `${targetUser.name} was removed from the channel by ${requesterName}.`,
      channelId,
    );

    return {
      success: true,
      message: `${targetUser.name} was removed from #${cleanChannelName(channel.name)}.`,
    };
  }

  async revokeInvitation(
    channelId: string,
    targetUserId: number,
    requesterId: number,
  ) {
    await this.requireChannelAccess(channelId, requesterId, true);

    const removed = await this.dbService.db
      .delete(channelMembers)
      .where(
        and(
          eq(channelMembers.channelId, channelId),
          eq(channelMembers.userId, targetUserId),
          eq(channelMembers.status, 'pending'),
        ),
      )
      .returning({ id: channelMembers.id });
    if (removed.length === 0) {
      throw new NotFoundException('No pending invitation for that person.');
    }

    return { success: true, message: 'Invitation revoked.' };
  }

  private memberSummary(u: {
    id: number;
    name: string;
    role: string | null;
    avatar: string | null;
    email: string;
  }) {
    return {
      id: u.id,
      name: u.name,
      role: u.role,
      email: u.email,
      avatarPerson: u.name.split(' ')[0].toLowerCase(),
      avatar: u.avatar,
    };
  }

  async getChannelInfo(
    channelId: string,
    userId: number,
    workspaceId?: number,
  ) {
    const canonicalChannelId = this.getCanonicalDmChannelId(channelId, userId);
    const access = await this.requireChannelAccess(canonicalChannelId, userId);

    const userColumns = {
      id: users.id,
      name: users.name,
      role: users.role,
      avatar: users.avatar,
      email: users.email,
    };

    // Direct Message handling
    if (!access.channel) {
      const participants = this.parseDmParticipants(canonicalChannelId) ?? [];
      const dmUsers = await this.dbService.db
        .select({ ...userColumns, status: users.status })
        .from(users)
        .where(inArray(users.id, participants));

      const otherUser = dmUsers.find((u) => u.id !== userId) || dmUsers[0];
      const sharedWorkspaceId =
        participants.length === 2
          ? await this.resolveSharedWorkspaceId(
              participants[0],
              participants[1],
              workspaceId,
            )
          : (workspaceId ?? null);
      const roleLabels = sharedWorkspaceId
        ? await this.getWorkspaceRoleLabels(sharedWorkspaceId, participants)
        : new Map<number, string>();
      const otherRole = otherUser
        ? (roleLabels.get(otherUser.id) ?? otherUser.role ?? null)
        : null;

      return {
        id: canonicalChannelId,
        name: otherUser ? `@${otherUser.name}` : canonicalChannelId,
        description: otherUser
          ? `Direct conversation with ${otherUser.name}`
          : 'Direct Message',
        role: otherRole,
        creatorId: null,
        teamId: null,
        avatar: otherUser?.avatar,
        status: otherUser?.status || 'Active',
        membersCount: dmUsers.length,
        members: dmUsers.map((u) =>
          this.memberSummary({
            ...u,
            role: roleLabels.get(u.id) ?? u.role,
          }),
        ),
        pendingMembers: [],
        canManage: false,
        tasks: [],
        files: [],
      };
    }

    const channel = access.channel;
    const isGeneral =
      access.workspaceId !== null &&
      channel.id === generalChannelId(access.workspaceId);

    const memberUsers = isGeneral
      ? await this.dbService.db
          .select(userColumns)
          .from(workspaceMembers)
          .innerJoin(users, eq(workspaceMembers.userId, users.id))
          .where(
            and(
              eq(workspaceMembers.workspaceId, access.workspaceId!),
              eq(workspaceMembers.status, 'active'),
            ),
          )
      : await this.dbService.db
          .select(userColumns)
          .from(channelMembers)
          .innerJoin(users, eq(channelMembers.userId, users.id))
          .where(
            and(
              eq(channelMembers.channelId, channel.id),
              eq(channelMembers.status, 'accepted'),
            ),
          );

    const pendingUsers = await this.dbService.db
      .select({ ...userColumns, invitedAt: channelMembers.createdAt })
      .from(channelMembers)
      .innerJoin(users, eq(channelMembers.userId, users.id))
      .where(
        and(
          eq(channelMembers.channelId, channel.id),
          eq(channelMembers.status, 'pending'),
        ),
      );

    const membersMap = new Map<number, (typeof memberUsers)[number]>();
    if (channel.creatorId) {
      const [creator] = await this.dbService.db
        .select(userColumns)
        .from(users)
        .where(eq(users.id, channel.creatorId));
      if (creator) membersMap.set(creator.id, creator);
    }
    memberUsers.forEach((m) => membersMap.set(m.id, m));

    const channelTasks = await this.dbService.db
      .select()
      .from(tasks)
      .where(eq(tasks.channelId, channel.id));
    const mappedTasks = channelTasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority:
        t.priority === 'high'
          ? 'High'
          : t.priority === 'medium'
            ? 'Medium'
            : 'Low',
      color:
        t.priority === 'high'
          ? 'text-rose-600'
          : t.priority === 'medium'
            ? 'text-amber-500'
            : 'text-emerald-500',
      date: new Date(t.createdAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      }),
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      createdAt: t.createdAt.toISOString(),
    }));

    // Files are the attachments most recently shared in this channel.
    const recentAttachments = await this.dbService.db
      .select({
        attachments: messages.attachments,
        createdAt: messages.createdAt,
        senderName: users.name,
      })
      .from(messages)
      .leftJoin(users, eq(messages.senderId, users.id))
      .where(
        and(
          eq(messages.channelId, channel.id),
          isNotNull(messages.attachments),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(5);
    const mappedFiles = recentAttachments
      .map((m) => {
        const attachment = (
          Array.isArray(m.attachments) ? m.attachments[0] : null
        ) as MessageAttachment | null;
        if (!attachment) return null;
        return {
          name: attachment.name,
          fileId: attachment.fileId,
          url: attachment.url,
          icon: attachment.type || 'unknown',
          meta: attachment.size ? String(attachment.size) : 'Unknown size',
          time: new Date(m.createdAt).toLocaleDateString(),
          createdAt: m.createdAt.toISOString(),
          pinnedBy: m.senderName || 'Deleted user',
        };
      })
      .filter(Boolean);

    const roleLabels = access.workspaceId
      ? await this.getWorkspaceRoleLabels(access.workspaceId)
      : new Map<number, string>();

    return {
      id: channel.id,
      name: cleanChannelName(channel.name),
      workspaceId: access.workspaceId,
      description: channel.description || '',
      creatorId: channel.creatorId,
      teamId: channel.teamId ?? null,
      bgGradient: channel.bgGradient,
      isGeneral,
      canManage: access.canManage,
      members: Array.from(membersMap.values()).map((u) =>
        this.memberSummary({
          ...u,
          role: roleLabels.get(u.id) ?? u.role,
        }),
      ),
      pendingMembers: pendingUsers.map((u) => ({
        ...this.memberSummary({
          ...u,
          role: roleLabels.get(u.id) ?? u.role,
        }),
        invitedAt: u.invitedAt,
      })),
      tasks: mappedTasks,
      files: mappedFiles,
    };
  }

  async updateChannelInfo(
    channelId: string,
    userId: number,
    dto: UpdateChannelDto,
  ) {
    const access = await this.requireChannelAccess(channelId, userId, true);
    const channel = access.channel;
    if (!channel) {
      throw new BadRequestException('Direct messages have no channel settings');
    }
    const isGeneral =
      access.workspaceId !== null &&
      channel.id === generalChannelId(access.workspaceId);

    const name =
      dto.name !== undefined ? cleanChannelName(dto.name) : undefined;
    if (name !== undefined && !name) {
      throw new BadRequestException('Channel name cannot be empty');
    }
    if (isGeneral && name && name !== channel.name) {
      throw new BadRequestException('#general cannot be renamed');
    }

    await this.dbService.db
      .update(channels)
      .set({
        ...(name ? { name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.bgGradient !== undefined ? { bgGradient: dto.bgGradient } : {}),
        updatedAt: new Date(),
      })
      .where(eq(channels.id, channelId));

    return this.getChannelInfo(channelId, userId);
  }

  /** Active members of the workspace, for starting direct messages. */
  /** Workspace members someone can message, with unread counts for existing conversations. */
  async getDirectMessageUsers(userId: number, workspaceId?: number) {
    if (!workspaceId) return [];
    await this.workspacesService.requireAccess(userId, workspaceId);

    const [memberRows, roleLabels, [ws]] = await Promise.all([
      this.dbService.db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          avatar: users.avatar,
          status: users.status,
          presence: users.presence,
          role: users.role,
          department: users.department,
        })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.status, 'active'),
          ),
        )
        .orderBy(users.name),
      this.getWorkspaceRoleLabels(workspaceId),
      this.dbService.db
        .select({ ownerId: workspaces.ownerId })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .limit(1),
    ]);

    const people = [...memberRows];
    if (ws?.ownerId && !people.some((p) => p.id === ws.ownerId)) {
      const [ownerUser] = await this.dbService.db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          avatar: users.avatar,
          status: users.status,
          presence: users.presence,
          role: users.role,
          department: users.department,
        })
        .from(users)
        .where(eq(users.id, ws.ownerId))
        .limit(1);
      if (ownerUser) {
        people.push(ownerUser);
        people.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      }
    }

    const dmIdOf = (otherId: number) =>
      `dm-${Math.min(userId, otherId)}-${Math.max(userId, otherId)}`;
    const dmIds = people
      .filter((p) => p.id !== userId)
      .map((p) => dmIdOf(p.id));
    const unread = await this.countUnread(userId, dmIds, { fromStart: true });
    const lastActivity =
      dmIds.length > 0
        ? await this.dbService.db
            .select({
              channelId: messages.channelId,
              lastAt: sql<string>`max(${messages.createdAt})`,
            })
            .from(messages)
            .where(inArray(messages.channelId, dmIds))
            .groupBy(messages.channelId)
        : [];
    const lastByDm = new Map(
      lastActivity.map((r) => [r.channelId, new Date(r.lastAt).toISOString()]),
    );

    return people.map((p) => {
      const dmChannelId = p.id === userId ? null : dmIdOf(p.id);
      return {
        ...p,
        role: roleLabels.get(p.id) ?? p.role ?? 'Member',
        dmChannelId,
        unreadCount: dmChannelId ? (unread.get(dmChannelId) ?? 0) : 0,
        lastMessageAt: dmChannelId ? (lastByDm.get(dmChannelId) ?? null) : null,
      };
    });
  }

  /**
   * Enterprise WebRTC ICE Server Configuration
   * Provides configured STUN and TURN servers with fallback to public STUN.
   */
  getIceServers(): {
    iceServers: Array<{
      urls: string | string[];
      username?: string;
      credential?: string;
    }>;
    iceTransportPolicy: 'all' | 'relay';
  } {
    const stunUrls = process.env.STUN_SERVER_URL
      ? process.env.STUN_SERVER_URL.split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [
          'stun:stun.l.google.com:19302',
          'stun:stun1.l.google.com:19302',
          'stun:stun2.l.google.com:19302',
        ];

    const iceServers: Array<{
      urls: string | string[];
      username?: string;
      credential?: string;
    }> = [{ urls: stunUrls }];

    const turnUrl = process.env.TURN_SERVER_URL;
    const turnUsername = process.env.TURN_USERNAME;
    const turnCredential = process.env.TURN_CREDENTIAL;

    if (turnUrl) {
      const urls = turnUrl
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const turnEntry: {
        urls: string | string[];
        username?: string;
        credential?: string;
      } = { urls };
      if (turnUsername) turnEntry.username = turnUsername;
      if (turnCredential) turnEntry.credential = turnCredential;
      iceServers.push(turnEntry);
    }

    const forceRelay = process.env.WEBRTC_FORCE_RELAY === 'true';

    return {
      iceServers,
      iceTransportPolicy: forceRelay ? 'relay' : 'all',
    };
  }
}
