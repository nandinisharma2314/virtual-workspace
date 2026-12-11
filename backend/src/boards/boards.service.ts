import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import { eq, and, desc, asc, inArray, or, sql, ne } from 'drizzle-orm';
import { RealtimeService } from '../common/realtime.js';
import {
  CreateBoardDto,
  UpdateBoardDto,
  CreateBoardListDto,
  UpdateBoardListDto,
  MoveCardDto,
} from './dto/boards.dto.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasPermission,
  hasAnyPermission,
} from '../workspaces/workspace-access.js';
import {
  isDoneStatus,
  normalizeTaskStatus,
  statusForListTitle,
} from '../tasks/task-status.js';

const DEFAULT_LISTS = [
  { title: 'To Do', accent: 'bg-gray-400' },
  { title: 'In Progress', accent: 'bg-blue-500' },
  { title: 'In Review', accent: 'bg-amber-500' },
  { title: 'Done', accent: 'bg-emerald-500' },
];

@Injectable()
export class BoardsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
    private readonly realtime: RealtimeService,
  ) {}

  // --- Access ---

  private async isBoardMember(boardId: number, userId: number) {
    const [row] = await this.dbService.db
      .select({ id: schema.boardMembers.id })
      .from(schema.boardMembers)
      .where(
        and(
          eq(schema.boardMembers.boardId, boardId),
          eq(schema.boardMembers.userId, userId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /**
   * Loads a board the caller may see: any workspace member for public boards; private boards
   * only for their creator, board members and members with boards:read_all.
   */
  async getBoardAccess(boardId: number, userId: number) {
    const [board] = await this.dbService.db
      .select()
      .from(schema.boards)
      .where(eq(schema.boards.id, boardId));
    if (!board) {
      throw new NotFoundException(`Board with ID ${boardId} not found`);
    }

    const access = await this.workspacesService.requireAccess(
      userId,
      board.workspaceId,
    );
    const isCreator = board.creatorId === userId;
    if (
      board.isPrivate &&
      !isCreator &&
      !hasPermission(access, 'boards:read_all') &&
      !(await this.isBoardMember(board.id, userId))
    ) {
      throw new NotFoundException(`Board with ID ${boardId} not found`);
    }
    return { board, access, isCreator };
  }

  /** Tells open boards in the workspace that a board or its columns changed. */
  private announceBoard(
    workspaceId: number,
    boardId: number,
    action: 'created' | 'updated',
    becamePrivate = false,
  ) {
    this.realtime.emitResourceChange({
      kind: 'board',
      action,
      id: boardId,
      workspaceId,
      becamePrivate,
    });
  }

  private async getEditableBoard(boardId: number, userId: number) {
    const result = await this.getBoardAccess(boardId, userId);
    if (!result.isCreator && !hasPermission(result.access, 'boards:edit')) {
      throw new ForbiddenException(
        'You do not have permission to edit this board',
      );
    }
    return result;
  }

  // --- Boards ---

  async createBoard(
    userId: number,
    access: WorkspaceAccess,
    dto: CreateBoardDto,
  ) {
    const workspaceId = access.id;
    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      projectId: dto.projectId,
    });

    const title = (dto.title || dto.name || '').trim() || 'Untitled Board';
    const boardId = await this.dbService.db.transaction(async (tx) => {
      const [board] = await tx
        .insert(schema.boards)
        .values({
          workspaceId,
          projectId: dto.projectId || null,
          title,
          description: dto.description || null,
          bgGradient: dto.bgGradient || 'from-indigo-600 to-purple-600',
          isPrivate: dto.isPrivate || false,
          creatorId: userId,
        })
        .returning();

      await tx
        .insert(schema.boardMembers)
        .values({ boardId: board.id, userId, role: 'admin' });
      const lists = dto.lists?.length
        ? dto.lists.map((l) => ({
            title: l.title.trim(),
            accent: l.accent || 'bg-gray-400',
          }))
        : DEFAULT_LISTS;
      await tx.insert(schema.boardLists).values(
        lists.map((l, position) => ({
          boardId: board.id,
          ...l,
          position,
        })),
      );
      return board.id;
    });

    this.announceBoard(workspaceId, boardId, 'created');
    return this.findOneBoard(boardId);
  }

  async findAllBoards(access: WorkspaceAccess, userId: number) {
    const workspaceId = access.id;
    let boardList = await this.dbService.db
      .select({
        id: schema.boards.id,
        workspaceId: schema.boards.workspaceId,
        projectId: schema.boards.projectId,
        title: schema.boards.title,
        description: schema.boards.description,
        bgGradient: schema.boards.bgGradient,
        isPrivate: schema.boards.isPrivate,
        creatorId: schema.boards.creatorId,
        createdAt: schema.boards.createdAt,
        updatedAt: schema.boards.updatedAt,
      })
      .from(schema.boards)
      .where(eq(schema.boards.workspaceId, workspaceId))
      .orderBy(desc(schema.boards.createdAt));

    if (!hasPermission(access, 'boards:read_all')) {
      const memberships = await this.dbService.db
        .select({ boardId: schema.boardMembers.boardId })
        .from(schema.boardMembers)
        .where(eq(schema.boardMembers.userId, userId));
      const memberBoardIds = new Set(memberships.map((m) => m.boardId));
      boardList = boardList.filter(
        (b) =>
          !b.isPrivate || b.creatorId === userId || memberBoardIds.has(b.id),
      );
    }

    const boardIds = boardList.map((b) => b.id);
    const listCounts = await this.dbService.db
      .select({
        boardId: schema.boardLists.boardId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.boardLists)
      .where(inArray(schema.boardLists.boardId, boardIds))
      .groupBy(schema.boardLists.boardId);
    const taskCounts = await this.dbService.db
      .select({
        boardId: schema.tasks.boardId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.tasks)
      .where(inArray(schema.tasks.boardId, boardIds))
      .groupBy(schema.tasks.boardId);
    const listsByBoard = new Map(listCounts.map((r) => [r.boardId, r.count]));
    const tasksByBoard = new Map(taskCounts.map((r) => [r.boardId, r.count]));

    return boardList.map((b) => ({
      ...b,
      listCount: listsByBoard.get(b.id) ?? 0,
      taskCount: tasksByBoard.get(b.id) ?? 0,
    }));
  }

  /**
   * A board with its lists and cards. `onlyOwnCardsOf` limits the cards to those assigned to
   * or created by that user (for people who may only see their own tasks).
   */
  async findOneBoard(boardId: number, onlyOwnCardsOf?: number) {
    const [board] = await this.dbService.db
      .select()
      .from(schema.boards)
      .where(eq(schema.boards.id, boardId));

    if (!board) {
      throw new NotFoundException(`Board with ID ${boardId} not found`);
    }

    const lists = await this.dbService.db
      .select()
      .from(schema.boardLists)
      .where(eq(schema.boardLists.boardId, boardId))
      .orderBy(asc(schema.boardLists.position), asc(schema.boardLists.id));

    const tasks = await this.dbService.db
      .select({
        id: schema.tasks.id,
        title: schema.tasks.title,
        description: schema.tasks.description,
        status: schema.tasks.status,
        priority: schema.tasks.priority,
        projectId: schema.tasks.projectId,
        sprintId: schema.tasks.sprintId,
        boardId: schema.tasks.boardId,
        boardListId: schema.tasks.boardListId,
        order: schema.tasks.order,
        assigneeId: schema.tasks.assigneeId,
        creatorId: schema.tasks.creatorId,
        estimatedHours: schema.tasks.estimatedHours,
        storyPoints: schema.tasks.storyPoints,
        issueType: schema.tasks.issueType,
        coverColor: schema.tasks.coverColor,
        dueDate: schema.tasks.dueDate,
        completedAt: schema.tasks.completedAt,
        createdAt: schema.tasks.createdAt,
        assigneeName: schema.users.name,
        assigneeAvatar: schema.users.avatar,
        assigneeEmail: schema.users.email,
      })
      .from(schema.tasks)
      .leftJoin(schema.users, eq(schema.tasks.assigneeId, schema.users.id))
      .where(
        and(
          eq(schema.tasks.boardId, boardId),
          eq(schema.tasks.workspaceId, board.workspaceId),
          onlyOwnCardsOf
            ? or(
                eq(schema.tasks.assigneeId, onlyOwnCardsOf),
                eq(schema.tasks.creatorId, onlyOwnCardsOf),
              )
            : undefined,
        ),
      )
      .orderBy(asc(schema.tasks.order), asc(schema.tasks.id));

    const taskIds = tasks.map((t) => t.id);
    const checklistStats = await this.dbService.db
      .select({
        taskId: schema.taskChecklists.taskId,
        total: sql<number>`count(${schema.taskChecklistItems.id})::int`,
        completed: sql<number>`count(*) filter (where ${schema.taskChecklistItems.isCompleted})::int`,
      })
      .from(schema.taskChecklistItems)
      .innerJoin(
        schema.taskChecklists,
        eq(schema.taskChecklistItems.checklistId, schema.taskChecklists.id),
      )
      .where(inArray(schema.taskChecklists.taskId, taskIds))
      .groupBy(schema.taskChecklists.taskId);
    const commentCounts = await this.dbService.db
      .select({
        taskId: schema.taskComments.taskId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.taskComments)
      .where(inArray(schema.taskComments.taskId, taskIds))
      .groupBy(schema.taskComments.taskId);
    const checklistByTask = new Map(checklistStats.map((r) => [r.taskId, r]));
    const commentsByTask = new Map(
      commentCounts.map((r) => [r.taskId, r.count]),
    );

    // Every task appears in exactly one list: its own, else the first list whose title matches
    // its status, else the first list.
    const listIds = new Set(lists.map((l) => l.id));
    const listForTask = (t: (typeof tasks)[number]) => {
      if (t.boardListId && listIds.has(t.boardListId)) return t.boardListId;
      const status = normalizeTaskStatus(t.status);
      return (
        lists.find((l) => status && statusForListTitle(l.title) === status)
          ?.id ?? lists[0]?.id
      );
    };

    const populatedLists = lists.map((list) => ({
      ...list,
      tasks: tasks
        .filter((t) => listForTask(t) === list.id)
        .map((t) => ({
          ...t,
          checklistTotal: checklistByTask.get(t.id)?.total ?? 0,
          checklistCompleted: checklistByTask.get(t.id)?.completed ?? 0,
          commentsCount: commentsByTask.get(t.id) ?? 0,
        })),
    }));

    return {
      ...board,
      lists: populatedLists,
    };
  }

  async getBoard(boardId: number, userId: number) {
    const { access } = await this.getBoardAccess(boardId, userId);
    const seesAllCards = hasPermission(access, 'tasks:read_all');
    return this.findOneBoard(boardId, seesAllCards ? undefined : userId);
  }

  async updateBoard(boardId: number, userId: number, dto: UpdateBoardDto) {
    const { board } = await this.getEditableBoard(boardId, userId);
    const title = dto.title?.trim();
    const { updated, becamePrivate } = await this.dbService.db.transaction(
      async (tx) => {
        const [current] = await tx
          .select({ isPrivate: schema.boards.isPrivate })
          .from(schema.boards)
          .where(eq(schema.boards.id, boardId))
          .for('update');
        if (!current)
          throw new NotFoundException(`Board with ID ${boardId} not found`);
        const [updated] = await tx
          .update(schema.boards)
          .set({
            ...(title ? { title } : {}),
            ...(dto.description !== undefined
              ? { description: dto.description }
              : {}),
            ...(dto.bgGradient !== undefined
              ? { bgGradient: dto.bgGradient }
              : {}),
            ...(dto.isPrivate !== undefined
              ? { isPrivate: dto.isPrivate }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(schema.boards.id, boardId))
          .returning();

        return {
          updated,
          becamePrivate: !current.isPrivate && updated.isPrivate,
        };
      },
    );
    this.announceBoard(board.workspaceId, boardId, 'updated', becamePrivate);
    return updated;
  }

  /** Deletes the board; its cards stay as tasks (they may belong to projects or sprints). */
  async deleteBoard(boardId: number, userId: number) {
    const { access, isCreator } = await this.getBoardAccess(boardId, userId);
    if (!isCreator && !hasPermission(access, 'boards:delete')) {
      throw new ForbiddenException(
        'You do not have permission to delete this board',
      );
    }

    const { detached, deleted, members } = await this.dbService.db.transaction(
      async (tx) => {
        const [current] = await tx
          .select()
          .from(schema.boards)
          .where(eq(schema.boards.id, boardId))
          .for('update');
        if (!current)
          throw new NotFoundException(`Board with ID ${boardId} not found`);
        const members = current.isPrivate
          ? await tx
              .select({ userId: schema.boardMembers.userId })
              .from(schema.boardMembers)
              .where(eq(schema.boardMembers.boardId, boardId))
          : [];
        const rows = await tx
          .update(schema.tasks)
          .set({ boardId: null, boardListId: null, updatedAt: new Date() })
          .where(eq(schema.tasks.boardId, boardId))
          .returning({ id: schema.tasks.id });
        // lists and board members cascade
        await tx.delete(schema.boards).where(eq(schema.boards.id, boardId));
        return { detached: rows.length, deleted: current, members };
      },
    );

    this.realtime.emitResourceChange({
      kind: 'board',
      action: 'deleted',
      id: deleted.id,
      workspaceId: deleted.workspaceId,
      deletedWasPublic: !deleted.isPrivate,
      deletedCreatorId: deleted.creatorId,
      deletedMembers: members.map(({ userId }) => userId),
    });
    return {
      success: true,
      message:
        detached > 0
          ? `Board deleted. Its ${detached} card(s) were kept as tasks.`
          : 'Board deleted successfully',
    };
  }

  // --- Lists ---

  private async getListOfBoard(boardId: number, listId: number) {
    const [list] = await this.dbService.db
      .select()
      .from(schema.boardLists)
      .where(
        and(
          eq(schema.boardLists.id, listId),
          eq(schema.boardLists.boardId, boardId),
        ),
      );
    if (!list) {
      throw new NotFoundException('List not found on this board');
    }
    return list;
  }

  async createList(boardId: number, userId: number, dto: CreateBoardListDto) {
    const { board } = await this.getEditableBoard(boardId, userId);

    const [{ count }] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.boardLists)
      .where(eq(schema.boardLists.boardId, boardId));

    const [list] = await this.dbService.db
      .insert(schema.boardLists)
      .values({
        boardId,
        title: dto.title.trim(),
        accent: dto.accent || 'bg-gray-400',
        position: dto.position ?? count,
      })
      .returning();

    this.announceBoard(board.workspaceId, boardId, 'updated');
    return list;
  }

  async updateList(
    boardId: number,
    listId: number,
    userId: number,
    dto: UpdateBoardListDto,
  ) {
    const { board } = await this.getEditableBoard(boardId, userId);
    await this.getListOfBoard(boardId, listId);

    const title = dto.title?.trim();
    const [updated] = await this.dbService.db
      .update(schema.boardLists)
      .set({
        ...(title ? { title } : {}),
        ...(dto.accent ? { accent: dto.accent } : {}),
        ...(dto.position !== undefined ? { position: dto.position } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.boardLists.id, listId),
          eq(schema.boardLists.boardId, boardId),
        ),
      )
      .returning();

    this.announceBoard(board.workspaceId, boardId, 'updated');
    return updated;
  }

  /** Deletes a column; its cards move to the first remaining column (or off the board). */
  async deleteList(boardId: number, listId: number, userId: number) {
    const { board } = await this.getEditableBoard(boardId, userId);
    await this.getListOfBoard(boardId, listId);

    const [fallback] = await this.dbService.db
      .select({ id: schema.boardLists.id })
      .from(schema.boardLists)
      .where(
        and(
          eq(schema.boardLists.boardId, boardId),
          ne(schema.boardLists.id, listId),
        ),
      )
      .orderBy(asc(schema.boardLists.position), asc(schema.boardLists.id))
      .limit(1);

    await this.dbService.db.transaction(async (tx) => {
      await tx
        .update(schema.tasks)
        .set(
          fallback
            ? { boardListId: fallback.id, updatedAt: new Date() }
            : { boardId: null, boardListId: null, updatedAt: new Date() },
        )
        .where(eq(schema.tasks.boardListId, listId));
      await tx
        .delete(schema.boardLists)
        .where(
          and(
            eq(schema.boardLists.id, listId),
            eq(schema.boardLists.boardId, boardId),
          ),
        );
    });

    this.announceBoard(board.workspaceId, boardId, 'updated');
    return { success: true, message: 'List deleted successfully' };
  }

  // --- Cards ---

  async moveCard(boardId: number, dto: MoveCardDto, userId: number) {
    const { board, access } = await this.getBoardAccess(boardId, userId);
    const targetList = await this.getListOfBoard(boardId, dto.targetListId);

    const updated = await this.dbService.db.transaction(async (tx) => {
      const [task] = await tx
        .select()
        .from(schema.tasks)
        .where(
          and(
            eq(schema.tasks.id, dto.taskId),
            eq(schema.tasks.workspaceId, board.workspaceId),
          ),
        )
        .for('update');
      if (!task) {
        throw new NotFoundException('Card not found in this workspace');
      }

      const canMove =
        hasAnyPermission(access, 'boards:edit', 'tasks:edit_all') ||
        (task.assigneeId === userId &&
          hasPermission(access, 'tasks:edit_assigned')) ||
        (task.creatorId === userId && hasPermission(access, 'tasks:create'));
      if (!canMove) {
        throw new ForbiddenException(
          'You do not have permission to move this card',
        );
      }

      const status =
        dto.status ||
        statusForListTitle(targetList.title) ||
        task.status ||
        'todo';
      const wasDone = isDoneStatus(task.status);
      const isDone = isDoneStatus(status);

      const [moved] = await tx
        .update(schema.tasks)
        .set({
          boardId,
          boardListId: targetList.id,
          status,
          order: dto.newOrder ?? task.order,
          ...(isDone && !wasDone ? { completedAt: new Date() } : {}),
          ...(!isDone && wasDone ? { completedAt: null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.tasks.id, task.id))
        .returning();

      await tx.insert(schema.taskActivities).values({
        taskId: task.id,
        userId,
        action: 'moved_list',
        details: {
          targetListId: targetList.id,
          targetListTitle: targetList.title,
          status,
        },
      });

      return moved;
    });

    this.realtime.emitResourceChange({
      kind: 'task',
      action: 'updated',
      id: updated.id,
      workspaceId: board.workspaceId,
    });
    return updated;
  }
}
