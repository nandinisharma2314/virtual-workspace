import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CreateFileDto,
  UpdateFileDto,
  UploadUrlQueryDto,
} from './dto/create-file.dto.js';
import { DatabaseService } from '../database/database.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';
import { ChatService } from '../chat/chat.service.js';
import { StorageService } from '../storage/storage.service.js';
import { SystemConfigService } from '../system-config/system-config.service.js';
import * as schema from '../database/schema.js';
import { eq, desc, and, isNull } from 'drizzle-orm';
import {
  beforePageCursor,
  finishListPage,
  ListPage,
  pageTimestamp,
} from '../common/list-page.js';

type FileRow = typeof schema.files.$inferSelect;

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly notificationsService: NotificationsService,
    private readonly workspacesService: WorkspacesService,
    private readonly chatService: ChatService,
    private readonly storage: StorageService,
    private readonly systemConfig: SystemConfigService,
  ) {}

  getStorageStatus() {
    return this.storage.getStatus();
  }

  /** Enforces the admin console's size and extension limits. */
  private async assertAllowed(fileName: string, size?: number | null) {
    const policy = await this.systemConfig.getUploadPolicy();
    const extension = fileName.includes('.')
      ? fileName.split('.').pop()!.toLowerCase()
      : '';
    if (
      policy.allowedExtensions.length > 0 &&
      !policy.allowedExtensions.includes(extension)
    ) {
      throw new BadRequestException(
        `Files of type ".${extension || '?'}" are not allowed. Allowed: ${policy.allowedExtensions.join(', ')}`,
      );
    }
    if (size && size > policy.maxBytes) {
      throw new BadRequestException(
        `Files must be smaller than ${policy.maxUploadSizeMB} MB`,
      );
    }
  }

  /**
   * Files shared in a conversation or call follow its access: chat channels and DMs, and
   * meeting calls (meeting_<id>) for the people who can join them.
   */
  private async canUseRoom(roomId: string, userId: number) {
    return (await this.chatService.getCallRoomAccess(roomId, userId)).canJoin;
  }

  /** Uploads into a channel need chat access; workspace uploads need files:manage. */
  private async assertCanUpload(
    access: WorkspaceAccess,
    userId: number,
    channelId?: string,
  ) {
    if (channelId) {
      if (!(await this.canUseRoom(channelId, userId))) {
        throw new ForbiddenException(
          'You cannot share files in this conversation',
        );
      }
      return;
    }
    if (!hasPermission(access, 'files:manage')) {
      throw new ForbiddenException(
        'You do not have permission to upload files to this workspace',
      );
    }
  }

  async generateUploadUrl(
    query: UploadUrlQueryDto,
    access: WorkspaceAccess,
    userId: number,
    channelId?: string,
  ) {
    await this.assertCanUpload(access, userId, channelId);
    await this.assertAllowed(query.filename, query.size);
    if (!this.storage.isConfigured && !this.storage.localStorageEnabled) {
      throw new ServiceUnavailableException(
        'File storage is not configured on this server',
      );
    }

    const storageKey = StorageService.buildKey(access.id, query.filename);
    const uploadUrl = await this.storage.createUploadUrl(
      storageKey,
      query.contentType || 'application/octet-stream',
      query.size,
    );
    return { uploadUrl, storageKey, provider: this.storage.provider };
  }

  async create(dto: CreateFileDto, userId: number, access: WorkspaceAccess) {
    const workspaceId = access.id;
    const channelId = dto.channelId
      ? this.chatService.getCanonicalDmChannelId(dto.channelId, userId)
      : undefined;
    await this.assertCanUpload(access, userId, channelId);
    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      projectId: dto.projectId,
    });

    let storedSize: number | null = null;
    if (dto.storageKey) {
      // Only keys issued for this workspace by GET /files/upload-url can be registered.
      if (!StorageService.isKeyForWorkspace(dto.storageKey, workspaceId)) {
        throw new BadRequestException(
          'Unknown storage key; request an upload URL first',
        );
      }
      const [alreadyRegistered] = await this.dbService.db
        .select({ id: schema.files.id })
        .from(schema.files)
        .where(eq(schema.files.storageKey, dto.storageKey))
        .limit(1);
      if (alreadyRegistered) {
        throw new ConflictException('This upload has already been saved');
      }
      // The size on record is what was actually stored, not what the client says.
      storedSize = await this.storage.statObject(dto.storageKey);
      if (storedSize === null) {
        throw new BadRequestException(
          'The file was not uploaded. Please try again.',
        );
      }
      await this.assertAllowed(dto.name, storedSize);
    } else if (!dto.url) {
      throw new BadRequestException('Either storageKey or url is required');
    }

    const [inserted] = await this.dbService.db
      .insert(schema.files)
      .values({
        name: dto.name.trim(),
        url: dto.storageKey
          ? this.storage.publicUrlFor(dto.storageKey)
          : dto.url!,
        storageKey: dto.storageKey || null,
        size: storedSize ?? dto.size ?? null,
        type: dto.type || null,
        uploadedById: userId,
        projectId: dto.projectId || null,
        workspaceId,
        channelId: channelId || null,
        createdAt: new Date(),
      })
      .returning();

    // Conversation attachments are announced by their message, not as workspace files.
    if (!channelId) {
      const [user] = await this.dbService.db
        .select({ name: schema.users.name })
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      await this.notificationsService.notifyWorkspaceMembers(
        workspaceId,
        `${user?.name || 'A team member'} uploaded a new file: "${inserted.name}"`,
        'File',
        userId,
      );
    }

    return inserted;
  }

  /** Workspace files (not chat attachments), newest first. */
  async findAll(workspaceId: number, { limit, projectId, cursor }: ListPage) {
    const rows = await this.dbService.db
      .select({
        id: schema.files.id,
        cursorTimestamp: pageTimestamp(schema.files.createdAt),
        name: schema.files.name,
        url: schema.files.url,
        storageKey: schema.files.storageKey,
        size: schema.files.size,
        type: schema.files.type,
        uploadedById: schema.files.uploadedById,
        projectId: schema.files.projectId,
        workspaceId: schema.files.workspaceId,
        createdAt: schema.files.createdAt,
        uploaderName: schema.users.name,
        uploaderAvatar: schema.users.avatar,
        uploaderEmail: schema.users.email,
      })
      .from(schema.files)
      .leftJoin(schema.users, eq(schema.files.uploadedById, schema.users.id))
      .where(
        and(
          eq(schema.files.workspaceId, workspaceId),
          isNull(schema.files.channelId),
          beforePageCursor(schema.files.createdAt, schema.files.id, cursor),
          projectId ? eq(schema.files.projectId, projectId) : undefined,
        ),
      )
      .orderBy(desc(schema.files.createdAt), desc(schema.files.id))
      .limit(limit + 1);
    return finishListPage(rows, limit);
  }

  /** Loads a file the caller may access: chat attachments follow chat access. */
  async getFileAccess(id: number, userId: number) {
    const [file] = await this.dbService.db
      .select()
      .from(schema.files)
      .where(eq(schema.files.id, id));
    if (!file) {
      throw new NotFoundException(`File with ID ${id} not found`);
    }

    if (file.channelId) {
      if (!(await this.canUseRoom(file.channelId, userId))) {
        throw new NotFoundException(`File with ID ${id} not found`);
      }
      return { file, access: null as WorkspaceAccess | null };
    }
    const access = await this.workspacesService.requireAccess(
      userId,
      file.workspaceId,
    );
    return { file, access };
  }

  /** Uploaders manage their own files; other people's files need files:delete_any. */
  private async assertCanManage(
    file: FileRow,
    access: WorkspaceAccess | null,
    userId: number,
  ) {
    if (file.uploadedById === userId) return;
    const workspaceAccess =
      access ??
      (await this.workspacesService.requireAccess(userId, file.workspaceId));
    if (!hasPermission(workspaceAccess, 'files:delete_any')) {
      throw new ForbiddenException(
        'Only the person who uploaded this file or a workspace admin can change it',
      );
    }
  }

  async generateDownloadUrl(id: number, userId: number) {
    const { file } = await this.getFileAccess(id, userId);

    if (!file.storageKey) {
      if (file.url && /^https?:\/\//.test(file.url)) {
        return { downloadUrl: file.url };
      }
      throw new NotFoundException('This file has no stored content');
    }

    try {
      return {
        downloadUrl: await this.storage.createDownloadUrl(
          file.storageKey,
          file.name,
        ),
      };
    } catch (err) {
      this.logger.error(
        `Failed to create download URL for file ${id}: ${err instanceof Error ? err.message : 'Unknown storage error'}`,
      );
      throw new ServiceUnavailableException('File storage is not available');
    }
  }

  async findOne(id: number, userId: number) {
    return (await this.getFileAccess(id, userId)).file;
  }

  async update(id: number, userId: number, dto: UpdateFileDto) {
    const { file, access } = await this.getFileAccess(id, userId);
    await this.assertCanManage(file, access, userId);
    if (dto.projectId !== undefined && file.workspaceId) {
      await this.workspacesService.assertReferencesInWorkspace(
        file.workspaceId,
        { projectId: dto.projectId },
      );
    }

    const changes = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.projectId !== undefined
        ? { projectId: dto.projectId || null }
        : {}),
    };
    if (Object.keys(changes).length === 0) {
      return file;
    }

    const [updated] = await this.dbService.db
      .update(schema.files)
      .set(changes)
      .where(eq(schema.files.id, id))
      .returning();

    return updated;
  }

  async remove(id: number, userId: number) {
    const { file, access } = await this.getFileAccess(id, userId);
    await this.assertCanManage(file, access, userId);

    const [deleted] = await this.dbService.db
      .delete(schema.files)
      .where(eq(schema.files.id, id))
      .returning();
    await this.storage.deleteObjects([file.storageKey]);

    return { message: 'File deleted successfully', file: deleted };
  }
}
