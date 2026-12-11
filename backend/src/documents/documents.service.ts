import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreateDocumentDto,
  UpdateDocumentDto,
} from './dto/create-document.dto.js';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import { eq, desc, and, sql } from 'drizzle-orm';
import {
  beforePageCursor,
  finishListPage,
  ListPage,
  pageTimestamp,
} from '../common/list-page.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';

type DocumentOwner = Pick<
  typeof schema.documents.$inferSelect,
  'id' | 'authorId' | 'workspaceId'
>;

@Injectable()
export class DocumentsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
  ) {}

  private columns() {
    return {
      id: schema.documents.id,
      title: schema.documents.title,
      content: schema.documents.content,
      projectId: schema.documents.projectId,
      authorId: schema.documents.authorId,
      workspaceId: schema.documents.workspaceId,
      createdAt: schema.documents.createdAt,
      updatedAt: schema.documents.updatedAt,
      authorName: schema.users.name,
      authorAvatar: schema.users.avatar,
    };
  }

  private async getDocumentOwner(id: number) {
    const [doc] = await this.dbService.db
      .select({
        id: schema.documents.id,
        authorId: schema.documents.authorId,
        workspaceId: schema.documents.workspaceId,
      })
      .from(schema.documents)
      .where(eq(schema.documents.id, id));
    if (!doc) throw new NotFoundException(`Document with ID ${id} not found`);
    return doc;
  }

  /** Any workspace member can read a document; authors and documents:manage can change it. */
  private async getDocumentAccess(doc: DocumentOwner, userId: number) {
    const access = await this.workspacesService.requireAccess(
      userId,
      doc.workspaceId,
    );
    const canEdit =
      doc.authorId === userId || hasPermission(access, 'documents:manage');
    return { access, canEdit };
  }

  async create(
    dto: CreateDocumentDto,
    userId: number,
    access: WorkspaceAccess,
  ) {
    await this.workspacesService.assertReferencesInWorkspace(access.id, {
      projectId: dto.projectId,
    });

    const [doc] = await this.dbService.db
      .insert(schema.documents)
      .values({
        title: dto.title?.trim() || 'Untitled Document',
        content: dto.content ?? '',
        projectId: dto.projectId || null,
        authorId: userId,
        workspaceId: access.id,
      })
      .returning();
    return doc;
  }

  async findAll(workspaceId: number, { limit, projectId, cursor }: ListPage) {
    const rows = await this.dbService.db
      .select({
        ...this.columns(),
        cursorTimestamp: pageTimestamp(schema.documents.updatedAt),
      })
      .from(schema.documents)
      .leftJoin(schema.users, eq(schema.documents.authorId, schema.users.id))
      .where(
        and(
          eq(schema.documents.workspaceId, workspaceId),
          beforePageCursor(
            schema.documents.updatedAt,
            schema.documents.id,
            cursor,
          ),
          projectId ? eq(schema.documents.projectId, projectId) : undefined,
        ),
      )
      .orderBy(desc(schema.documents.updatedAt), desc(schema.documents.id))
      .limit(limit + 1);
    return finishListPage(rows, limit);
  }

  async findOne(id: number, userId: number) {
    const [doc] = await this.dbService.db
      .select(this.columns())
      .from(schema.documents)
      .leftJoin(schema.users, eq(schema.documents.authorId, schema.users.id))
      .where(eq(schema.documents.id, id));
    if (!doc) throw new NotFoundException(`Document with ID ${id} not found`);
    const { canEdit } = await this.getDocumentAccess(doc, userId);
    return { ...doc, canEdit };
  }

  /**
   * Saves changes. With `baseUpdatedAt` (the version the editor started from), a save on top of
   * someone else's newer edit is refused with 409 and the current version, instead of silently
   * overwriting it.
   */
  async update(id: number, userId: number, dto: UpdateDocumentDto) {
    const doc = await this.getDocumentOwner(id);
    const { access, canEdit } = await this.getDocumentAccess(doc, userId);
    if (!canEdit) {
      throw new ForbiddenException(
        'You do not have permission to edit this document',
      );
    }
    if (dto.projectId) {
      await this.workspacesService.assertReferencesInWorkspace(access.id, {
        projectId: dto.projectId,
      });
    }

    const version = dto.baseUpdatedAt ? new Date(dto.baseUpdatedAt) : undefined;
    if (version && !Number.isFinite(version.getTime())) {
      throw new BadRequestException('Invalid document version timestamp');
    }

    const [updated] = await this.dbService.db
      .update(schema.documents)
      .set({
        ...(dto.title !== undefined
          ? { title: dto.title?.trim() || 'Untitled Document' }
          : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId } : {}),
        updatedAt: sql`greatest(clock_timestamp(), date_trunc('milliseconds', ${schema.documents.updatedAt}) + interval '1 millisecond')`,
      })
      .where(
        and(
          eq(schema.documents.id, id),
          eq(schema.documents.workspaceId, access.id),
          version
            ? sql`date_trunc('milliseconds', ${schema.documents.updatedAt}) = ${version.toISOString()}::timestamptz`
            : undefined,
        ),
      )
      .returning();
    if (!updated) {
      const [current] = await this.dbService.db
        .select(this.columns())
        .from(schema.documents)
        .leftJoin(schema.users, eq(schema.documents.authorId, schema.users.id))
        .where(
          and(
            eq(schema.documents.id, id),
            eq(schema.documents.workspaceId, access.id),
          ),
        );
      if (!current)
        throw new NotFoundException(`Document with ID ${id} not found`);
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message:
          'This document was changed by someone else while you were editing.',
        document: current,
      });
    }
    return updated;
  }

  /** Authors delete their own documents; anyone else needs documents:delete_any. */
  async remove(id: number, userId: number) {
    const doc = await this.getDocumentOwner(id);
    const { access } = await this.getDocumentAccess(doc, userId);
    if (
      doc.authorId !== userId &&
      !hasPermission(access, 'documents:delete_any')
    ) {
      throw new ForbiddenException(
        'Only the author or a workspace admin can delete this document',
      );
    }
    await this.dbService.db
      .delete(schema.documents)
      .where(eq(schema.documents.id, id));
    return { success: true };
  }
}
