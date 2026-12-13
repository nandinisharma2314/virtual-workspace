import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { RealtimeService } from '../common/realtime.js';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';
import { eq, desc, asc, and, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { CreateTaskDto } from './dto/create-task.dto.js';
import { UpdateTaskDto } from './dto/update-task.dto.js';
import { isDoneStatus, statusForListTitle } from './task-status.js';
import { toDueDate } from './due-date.js';

const taskColumns = {
  id: schema.tasks.id,
  title: schema.tasks.title,
  description: schema.tasks.description,
  status: schema.tasks.status,
  priority: schema.tasks.priority,
  projectId: schema.tasks.projectId,
  workspaceId: schema.tasks.workspaceId,
  sprintId: schema.tasks.sprintId,
  boardId: schema.tasks.boardId,
  boardListId: schema.tasks.boardListId,
  order: schema.tasks.order,
  assigneeId: schema.tasks.assigneeId,
  creatorId: schema.tasks.creatorId,
  teamId: schema.tasks.teamId,
  teamName: schema.teams.name,
  channelId: schema.tasks.channelId,
  estimatedHours: schema.tasks.estimatedHours,
  storyPoints: schema.tasks.storyPoints,
  issueType: schema.tasks.issueType,
  isCommon: schema.tasks.isCommon,
  coverColor: schema.tasks.coverColor,
  dueDate: schema.tasks.dueDate,
  completedAt: schema.tasks.completedAt,
  createdAt: schema.tasks.createdAt,
  updatedAt: schema.tasks.updatedAt,
  assigneeName: schema.users.name,
  assigneeAvatar: schema.users.avatar,
};

/** Task lists carry a short description preview; the full text comes with the task itself. */
const LIST_DESCRIPTION_CHARS = 280;
const MAX_TASK_PAGE = 2000;

const taskListColumns = {
  ...taskColumns,
  description: sql<
    string | null
  >`left(${schema.tasks.description}, ${LIST_DESCRIPTION_CHARS})`,
};

export interface TaskListFilters {
  assignedOnly?: boolean;
  sprintId?: number;
  projectId?: number;
  boardId?: number;
  assigneeId?: number;
  status?: string;
  dueFrom?: Date;
  dueTo?: Date;
  limit?: number;
  offset?: number;
}

export interface TaskAccess {
  task: NonNullable<Awaited<ReturnType<TasksService['findOne']>>>;
  access: WorkspaceAccess;
  canEdit: boolean;
}

@Injectable()
export class TasksService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly notificationsService: NotificationsService,
    private readonly workspacesService: WorkspacesService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Lets open boards and lists in the workspace refresh (ids only; clients refetch). */
  private announceChange(
    workspaceId: number | null,
    action: 'created' | 'updated' | 'deleted',
    task: Pick<
      typeof schema.tasks.$inferSelect,
      'id' | 'creatorId' | 'assigneeId'
    >,
    previousAssigneeId?: number | null,
  ) {
    if (!workspaceId) return;
    this.realtime.emitResourceChange({
      kind: 'task',
      workspaceId,
      action,
      id: task.id,
      previousAssigneeId,
      ...(action === 'deleted'
        ? {
            deletedCreatorId: task.creatorId,
            deletedAssigneeId: task.assigneeId,
          }
        : {}),
    });
  }

  /**
   * Loads a task the caller may see: members with tasks:read_all see every task in the
   * workspace, others the tasks assigned to them or created by them.
   */
  async getTaskAccess(taskId: number, userId: number): Promise<TaskAccess> {
    const task = await this.findOne(taskId);
    if (!task) {
      throw new NotFoundException(`Task with ID ${taskId} not found`);
    }
    const access = await this.workspacesService.requireAccess(
      userId,
      task.workspaceId,
    );
    const isAssignee = task.assigneeId === userId;
    const isCreator = task.creatorId === userId;
    let isTeamMember = false;
    let isMentioned = false;
    if (!hasPermission(access, 'tasks:read_all') && !isAssignee && !isCreator) {
      if (task.teamId) {
        const [teamAccess] = await this.dbService.db
          .select({ id: schema.teams.id })
          .from(schema.teams)
          .leftJoin(
            schema.teamMembers,
            and(
              eq(schema.teamMembers.teamId, schema.teams.id),
              eq(schema.teamMembers.userId, userId),
            ),
          )
          .where(
            and(
              eq(schema.teams.id, task.teamId),
              or(
                eq(schema.teams.leadId, userId),
                eq(schema.teams.managerId, userId),
                eq(schema.teamMembers.userId, userId),
              ),
            ),
          )
          .limit(1);
        isTeamMember = Boolean(teamAccess);
      }
      if (!isTeamMember) {
        const [mentionRow] = await this.dbService.db
          .select({ id: schema.taskMentions.id })
          .from(schema.taskMentions)
          .where(
            and(
              eq(schema.taskMentions.taskId, taskId),
              eq(schema.taskMentions.userId, userId),
            ),
          )
          .limit(1);
        isMentioned = Boolean(mentionRow);
      }
    }
    if (
      !hasPermission(access, 'tasks:read_all') &&
      !isAssignee &&
      !isCreator &&
      !isTeamMember &&
      !isMentioned
    ) {
      throw new NotFoundException(`Task with ID ${taskId} not found`);
    }
    const canEdit =
      hasPermission(access, 'tasks:edit_all') ||
      (isAssignee && hasPermission(access, 'tasks:edit_assigned')) ||
      (isCreator && hasPermission(access, 'tasks:create'));
    return { task, access, canEdit };
  }

  private async getEditableTask(taskId: number, userId: number) {
    const result = await this.getTaskAccess(taskId, userId);
    if (!result.canEdit) {
      throw new ForbiddenException(
        'You do not have permission to edit this task',
      );
    }
    return result;
  }

  /**
   * Elevated task assignment rights come from permission, not a built-in role
   * name: the workspace owner, or anyone whose (owner-made) role includes
   * teams:manage. Team leads (actual teams.leadId holders) without it are
   * scoped to their own teams in assertTeamLeadCanAssign.
   */
  private isManagerOrAdminRole(access: WorkspaceAccess) {
    return hasPermission(access, 'teams:manage');
  }

  private async isWorkspaceManagerOrAdmin(
    workspaceId: number,
    userId: number | null | undefined,
  ): Promise<boolean> {
    if (!userId) return false;
    const [ws] = await this.dbService.db
      .select({ ownerId: schema.workspaces.ownerId })
      .from(schema.workspaces)
      .where(eq(schema.workspaces.id, workspaceId))
      .limit(1);
    if (ws?.ownerId === userId) return true;

    const [member] = await this.dbService.db
      .select({ permissions: schema.workspaceRoles.permissions })
      .from(schema.workspaceMembers)
      .leftJoin(
        schema.workspaceRoles,
        eq(schema.workspaceMembers.roleId, schema.workspaceRoles.id),
      )
      .where(
        and(
          eq(schema.workspaceMembers.workspaceId, workspaceId),
          eq(schema.workspaceMembers.userId, userId),
          eq(schema.workspaceMembers.status, 'active'),
        ),
      )
      .limit(1);
    const permissions = (member?.permissions as string[] | undefined) ?? [];
    return permissions.includes('teams:manage');
  }

  /**
   * Team leads can assign tasks only to members of teams they lead (or themselves),
   * unless the task is a common task coming from a Manager or Admin.
   */
  private async assertTeamLeadCanAssign(
    access: WorkspaceAccess,
    actorId: number,
    assigneeId: number | null | undefined,
    existing?: {
      creatorId: number | null;
      assigneeId: number | null;
      isCommon: boolean;
    },
  ) {
    if (!assigneeId || assigneeId === actorId) {
      return;
    }
    if (this.isManagerOrAdminRole(access)) {
      return;
    }
    // Only actual team leads are scoped (to their teams); other members are
    // governed by the regular task permissions checked by callers.
    const [ledTeam] = await this.dbService.db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.workspaceId, access.id),
          eq(schema.teams.leadId, actorId),
        ),
      )
      .limit(1);
    if (!ledTeam) {
      return;
    }

    const [teamMatch] = await this.dbService.db
      .select({ id: schema.teamMembers.id })
      .from(schema.teamMembers)
      .innerJoin(schema.teams, eq(schema.teamMembers.teamId, schema.teams.id))
      .where(
        and(
          eq(schema.teams.workspaceId, access.id),
          eq(schema.teams.leadId, actorId),
          eq(schema.teamMembers.userId, assigneeId),
        ),
      )
      .limit(1);
    if (teamMatch) return;

    if (existing) {
      const fromManager = await this.isWorkspaceManagerOrAdmin(
        access.id,
        existing.creatorId,
      );
      if (
        fromManager &&
        (existing.isCommon ||
          existing.assigneeId === null ||
          existing.assigneeId === actorId)
      ) {
        return;
      }
    }

    throw new ForbiddenException(
      'Team leads can only assign tasks to their own team members unless it is a common task from a manager',
    );
  }

  async create(dto: CreateTaskDto, userId: number, access: WorkspaceAccess) {
    const workspaceId = access.id;
    const assigneeId = dto.assigneeId === undefined ? userId : dto.assigneeId;
    if (
      assigneeId &&
      assigneeId !== userId &&
      !hasPermission(access, 'tasks:assign')
    ) {
      throw new ForbiddenException(
        'You do not have permission to assign tasks to others',
      );
    }
    if (dto.isCommon && !this.isManagerOrAdminRole(access)) {
      throw new ForbiddenException(
        'Only managers or admins can mark a task as a common task',
      );
    }
    if (dto.teamId && !this.isManagerOrAdminRole(access)) {
      throw new ForbiddenException(
        'Only managers or admins can assign tasks to a team',
      );
    }
    await this.assertTeamLeadCanAssign(access, userId, assigneeId);
    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      projectId: dto.projectId,
      sprintId: dto.sprintId,
      boardId: dto.boardId,
      boardListId: dto.boardListId,
      channelId: dto.channelId,
      assigneeId,
      teamId: dto.teamId,
    });

    const status = dto.status || 'todo';
    const newTask = await this.dbService.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(schema.tasks)
        .values({
          title: dto.title.trim(),
          description: dto.description || null,
          status,
          priority: dto.priority || 'medium',
          channelId: dto.channelId || null,
          sprintId: dto.sprintId || null,
          projectId: dto.projectId || null,
          boardId: dto.boardId || null,
          boardListId: dto.boardListId || null,
          order: dto.order ?? 0,
          workspaceId,
          estimatedHours: dto.estimatedHours ?? null,
          storyPoints: dto.storyPoints ?? null,
          issueType: dto.issueType || 'task',
          isCommon: Boolean(dto.isCommon && this.isManagerOrAdminRole(access)),
          coverColor: dto.coverColor || null,
          dueDate: toDueDate(dto.dueDate),
          assigneeId,
          teamId: dto.teamId ?? null,
          creatorId: userId,
          completedAt: isDoneStatus(status) ? new Date() : null,
        })
        .returning();

      await tx.insert(schema.taskActivities).values({
        taskId: created.id,
        userId,
        action: 'created',
        details: { title: created.title },
      });

      return created;
    });

    if (assigneeId && assigneeId !== userId) {
      await this.notifyAssignee(assigneeId, userId, newTask.title, workspaceId);
    }
    if (newTask.teamId) {
      await this.notifyTeamAssignment(
        newTask.teamId,
        userId,
        newTask.title,
        workspaceId,
        assigneeId,
      );
    }

    this.announceChange(workspaceId, 'created', newTask);
    return newTask;
  }

  private async getActorName(actorId: number): Promise<string> {
    const [actor] = await this.dbService.db
      .select({ name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, actorId));
    return actor?.name || 'Someone';
  }

  private async notifyAssignee(
    assigneeId: number,
    actorId: number,
    title: string,
    workspaceId: number,
  ) {
    const actorName = await this.getActorName(actorId);
    await this.notificationsService.createNotification(
      assigneeId,
      `${actorName} assigned you a task: "${title}"`,
      'task',
      workspaceId,
    );
  }

  private async notifyTeamAssignment(
    teamId: number,
    actorId: number,
    title: string,
    workspaceId: number,
    alreadyNotifiedAssigneeId?: number | null,
  ) {
    const [team] = await this.dbService.db
      .select({ name: schema.teams.name, leadId: schema.teams.leadId })
      .from(schema.teams)
      .where(eq(schema.teams.id, teamId))
      .limit(1);
    if (!team) return;

    const members = await this.dbService.db
      .select({ userId: schema.teamMembers.userId })
      .from(schema.teamMembers)
      .where(eq(schema.teamMembers.teamId, teamId));

    const recipientIds = new Set<number>(members.map((m) => m.userId));
    if (team.leadId) recipientIds.add(team.leadId);
    recipientIds.delete(actorId);
    if (alreadyNotifiedAssigneeId) {
      recipientIds.delete(alreadyNotifiedAssigneeId);
    }
    if (recipientIds.size === 0) return;

    const actorName = await this.getActorName(actorId);
    for (const recipientId of recipientIds) {
      await this.notificationsService.createNotification(
        recipientId,
        `${actorName} assigned task "${title}" to team "${team.name}"`,
        'task',
        workspaceId,
      );
    }
  }

  async findAll(
    access: WorkspaceAccess,
    userId: number,
    filters: TaskListFilters = {},
  ) {
    const onlyOwn =
      filters.assignedOnly || !hasPermission(access, 'tasks:read_all');
    const limit = Math.min(
      Math.max(filters.limit ?? MAX_TASK_PAGE, 1),
      MAX_TASK_PAGE,
    );

    let myTeamIds: number[] = [];
    let mentionedTaskIds: number[] = [];
    if (onlyOwn && !filters.assignedOnly) {
      const [ledOrManaged, memberTeams, mentionedRows] = await Promise.all([
        this.dbService.db
          .select({ id: schema.teams.id })
          .from(schema.teams)
          .where(
            and(
              eq(schema.teams.workspaceId, access.id),
              or(
                eq(schema.teams.leadId, userId),
                eq(schema.teams.managerId, userId),
              ),
            ),
          ),
        this.dbService.db
          .select({ teamId: schema.teamMembers.teamId })
          .from(schema.teamMembers)
          .innerJoin(
            schema.teams,
            eq(schema.teamMembers.teamId, schema.teams.id),
          )
          .where(
            and(
              eq(schema.teams.workspaceId, access.id),
              eq(schema.teamMembers.userId, userId),
            ),
          ),
        this.dbService.db
          .select({ taskId: schema.taskMentions.taskId })
          .from(schema.taskMentions)
          .where(eq(schema.taskMentions.userId, userId)),
      ]);
      myTeamIds = Array.from(
        new Set([
          ...ledOrManaged.map((t) => t.id),
          ...memberTeams.map((t) => t.teamId),
        ]),
      );
      mentionedTaskIds = mentionedRows.map((r) => r.taskId);
    }

    return this.dbService.db
      .select(taskListColumns)
      .from(schema.tasks)
      .leftJoin(schema.users, eq(schema.tasks.assigneeId, schema.users.id))
      .leftJoin(schema.teams, eq(schema.tasks.teamId, schema.teams.id))
      .where(
        and(
          eq(schema.tasks.workspaceId, access.id),
          onlyOwn
            ? filters.assignedOnly
              ? eq(schema.tasks.assigneeId, userId)
              : or(
                  eq(schema.tasks.assigneeId, userId),
                  eq(schema.tasks.creatorId, userId),
                  ...(myTeamIds.length > 0
                    ? [inArray(schema.tasks.teamId, myTeamIds)]
                    : []),
                  ...(mentionedTaskIds.length > 0
                    ? [inArray(schema.tasks.id, mentionedTaskIds)]
                    : []),
                )
            : undefined,
          filters.sprintId !== undefined
            ? eq(schema.tasks.sprintId, filters.sprintId)
            : undefined,
          filters.projectId !== undefined
            ? eq(schema.tasks.projectId, filters.projectId)
            : undefined,
          filters.boardId !== undefined
            ? eq(schema.tasks.boardId, filters.boardId)
            : undefined,
          filters.assigneeId !== undefined
            ? eq(schema.tasks.assigneeId, filters.assigneeId)
            : undefined,
          filters.status !== undefined
            ? eq(schema.tasks.status, filters.status)
            : undefined,
          filters.dueFrom
            ? gte(schema.tasks.dueDate, filters.dueFrom)
            : undefined,
          filters.dueTo ? lte(schema.tasks.dueDate, filters.dueTo) : undefined,
        ),
      )
      .orderBy(asc(schema.tasks.order), desc(schema.tasks.createdAt))
      .limit(limit)
      .offset(Math.max(filters.offset ?? 0, 0));
  }

  async findOne(id: number) {
    const [task] = await this.dbService.db
      .select({ ...taskColumns, assigneeEmail: schema.users.email })
      .from(schema.tasks)
      .leftJoin(schema.users, eq(schema.tasks.assigneeId, schema.users.id))
      .leftJoin(schema.teams, eq(schema.tasks.teamId, schema.teams.id))
      .where(eq(schema.tasks.id, id));

    return task || null;
  }

  async findFullTask(id: number) {
    const task = await this.findOne(id);
    if (!task) {
      throw new NotFoundException(`Task with ID ${id} not found`);
    }

    const checklists = await this.dbService.db
      .select()
      .from(schema.taskChecklists)
      .where(eq(schema.taskChecklists.taskId, id))
      .orderBy(asc(schema.taskChecklists.position));

    const items = await this.dbService.db
      .select()
      .from(schema.taskChecklistItems)
      .where(
        inArray(
          schema.taskChecklistItems.checklistId,
          checklists.map((c) => c.id),
        ),
      )
      .orderBy(asc(schema.taskChecklistItems.position));

    const populatedChecklists = checklists.map((c) => ({
      ...c,
      items: items.filter((i) => i.checklistId === c.id),
    }));

    const comments = await this.dbService.db
      .select({
        id: schema.taskComments.id,
        taskId: schema.taskComments.taskId,
        userId: schema.taskComments.userId,
        content: schema.taskComments.content,
        createdAt: schema.taskComments.createdAt,
        userName: schema.users.name,
        userAvatar: schema.users.avatar,
      })
      .from(schema.taskComments)
      .innerJoin(schema.users, eq(schema.taskComments.userId, schema.users.id))
      .where(eq(schema.taskComments.taskId, id))
      .orderBy(desc(schema.taskComments.createdAt));

    const activities = await this.dbService.db
      .select({
        id: schema.taskActivities.id,
        taskId: schema.taskActivities.taskId,
        userId: schema.taskActivities.userId,
        action: schema.taskActivities.action,
        details: schema.taskActivities.details,
        createdAt: schema.taskActivities.createdAt,
        userName: schema.users.name,
        userAvatar: schema.users.avatar,
      })
      .from(schema.taskActivities)
      .innerJoin(
        schema.users,
        eq(schema.taskActivities.userId, schema.users.id),
      )
      .where(eq(schema.taskActivities.taskId, id))
      .orderBy(desc(schema.taskActivities.createdAt));

    const creatorIsManagerOrAdmin = task.workspaceId
      ? await this.isWorkspaceManagerOrAdmin(task.workspaceId, task.creatorId)
      : false;

    return {
      ...task,
      creatorIsManagerOrAdmin,
      checklists: populatedChecklists,
      comments,
      activities,
    };
  }

  async update(id: number, dto: UpdateTaskDto, userId: number) {
    const { task: existing, access } = await this.getEditableTask(id, userId);
    const workspaceId = access.id;

    if (
      dto.assigneeId !== undefined &&
      dto.assigneeId !== existing.assigneeId &&
      !hasPermission(access, 'tasks:assign')
    ) {
      throw new ForbiddenException(
        'You do not have permission to reassign this task',
      );
    }
    if (dto.isCommon !== undefined && !this.isManagerOrAdminRole(access)) {
      throw new ForbiddenException(
        'Only managers or admins can change common task visibility',
      );
    }
    if (
      dto.teamId !== undefined &&
      dto.teamId !== existing.teamId &&
      !this.isManagerOrAdminRole(access)
    ) {
      throw new ForbiddenException(
        'Only managers or admins can assign tasks to a team',
      );
    }
    if (
      dto.assigneeId !== undefined &&
      dto.assigneeId !== existing.assigneeId
    ) {
      await this.assertTeamLeadCanAssign(
        access,
        userId,
        dto.assigneeId,
        existing,
      );
    }

    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      projectId: dto.projectId,
      sprintId: dto.sprintId,
      boardId: dto.boardId ?? (dto.boardListId ? existing.boardId : undefined),
      boardListId: dto.boardListId,
      channelId: dto.channelId,
      assigneeId: dto.assigneeId,
      teamId: dto.teamId,
    });

    if (dto.order === null || dto.issueType === null) {
      throw new BadRequestException('Order and issue type cannot be null');
    }

    const { updated, previousAssigneeId, previousTeamId } =
      await this.dbService.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(schema.tasks)
          .where(
            and(
              eq(schema.tasks.id, id),
              eq(schema.tasks.workspaceId, workspaceId),
            ),
          )
          .for('update');
        if (!current)
          throw new NotFoundException(`Task with ID ${id} not found`);
        const isAssignee = current.assigneeId === userId;
        const isCreator = current.creatorId === userId;
        if (
          !hasPermission(access, 'tasks:read_all') &&
          !isAssignee &&
          !isCreator
        ) {
          throw new NotFoundException(`Task with ID ${id} not found`);
        }
        if (
          !hasPermission(access, 'tasks:edit_all') &&
          !(isAssignee && hasPermission(access, 'tasks:edit_assigned')) &&
          !(isCreator && hasPermission(access, 'tasks:create'))
        ) {
          throw new ForbiddenException(
            'You do not have permission to edit this task',
          );
        }
        if (
          dto.assigneeId !== undefined &&
          dto.assigneeId !== current.assigneeId &&
          !hasPermission(access, 'tasks:assign')
        ) {
          throw new ForbiddenException(
            'You do not have permission to reassign this task',
          );
        }
        if (
          dto.boardListId &&
          dto.boardId === undefined &&
          existing.boardId !== current.boardId
        ) {
          throw new ConflictException(
            'The task board changed while you were editing',
          );
        }

        const updateData: Partial<typeof schema.tasks.$inferInsert> = {
          updatedAt: new Date(),
        };
        if (dto.title !== undefined) {
          if (!dto.title?.trim())
            throw new BadRequestException('Task title cannot be empty');
          updateData.title = dto.title.trim();
        }
        if (dto.description !== undefined)
          updateData.description = dto.description;
        if (dto.status !== undefined) {
          updateData.status = dto.status;
          const wasDone = isDoneStatus(current.status);
          const isDone = isDoneStatus(dto.status);
          if (isDone && !wasDone) updateData.completedAt = new Date();
          if (!isDone && wasDone) updateData.completedAt = null;
        }
        if (dto.priority !== undefined) updateData.priority = dto.priority;
        if (dto.channelId !== undefined)
          updateData.channelId = dto.channelId || null;
        if (dto.sprintId !== undefined)
          updateData.sprintId = dto.sprintId || null;
        if (dto.projectId !== undefined)
          updateData.projectId = dto.projectId || null;
        if (dto.boardId !== undefined) updateData.boardId = dto.boardId || null;
        if (dto.boardListId !== undefined)
          updateData.boardListId = dto.boardListId || null;
        else if (
          dto.boardId !== undefined &&
          (dto.boardId || null) !== current.boardId
        )
          updateData.boardListId = null;
        else if (
          dto.status &&
          dto.status !== current.status &&
          current.boardId &&
          current.boardListId
        ) {
          const lists = await tx
            .select({
              id: schema.boardLists.id,
              title: schema.boardLists.title,
            })
            .from(schema.boardLists)
            .where(eq(schema.boardLists.boardId, current.boardId))
            .orderBy(
              asc(schema.boardLists.position),
              asc(schema.boardLists.id),
            );
          const currentList = lists.find(
            (list) => list.id === current.boardListId,
          );
          const columnStatus = statusForListTitle(currentList?.title);
          if (columnStatus && columnStatus !== dto.status) {
            const target = lists.find(
              (list) => statusForListTitle(list.title) === dto.status,
            );
            if (target) updateData.boardListId = target.id;
          }
        }
        if (dto.order !== undefined) updateData.order = dto.order;
        if (dto.estimatedHours !== undefined)
          updateData.estimatedHours = dto.estimatedHours;
        if (dto.storyPoints !== undefined)
          updateData.storyPoints = dto.storyPoints;
        if (dto.issueType !== undefined) updateData.issueType = dto.issueType;
        if (dto.isCommon !== undefined) updateData.isCommon = dto.isCommon;
        if (dto.coverColor !== undefined)
          updateData.coverColor = dto.coverColor || null;
        if (dto.dueDate !== undefined)
          updateData.dueDate = toDueDate(dto.dueDate);
        if (dto.assigneeId !== undefined)
          updateData.assigneeId = dto.assigneeId;
        if (dto.teamId !== undefined) updateData.teamId = dto.teamId || null;

        const [updated] = await tx
          .update(schema.tasks)
          .set(updateData)
          .where(eq(schema.tasks.id, id))
          .returning();

        if (dto.status !== undefined && dto.status !== current.status) {
          await tx.insert(schema.taskActivities).values({
            taskId: id,
            userId,
            action: 'status_changed',
            details: { from: current.status, to: dto.status },
          });
        }
        if (
          dto.assigneeId !== undefined &&
          dto.assigneeId !== current.assigneeId
        ) {
          await tx.insert(schema.taskActivities).values({
            taskId: id,
            userId,
            action: 'assigned',
            details: { from: current.assigneeId, to: dto.assigneeId },
          });
        }
        if (dto.teamId !== undefined && dto.teamId !== current.teamId) {
          await tx.insert(schema.taskActivities).values({
            taskId: id,
            userId,
            action: 'team_assigned',
            details: { from: current.teamId, to: dto.teamId },
          });
        }

        return {
          updated,
          previousAssigneeId: current.assigneeId,
          previousTeamId: current.teamId,
        };
      });

    this.announceChange(
      workspaceId,
      'updated',
      updated,
      previousAssigneeId !== updated.assigneeId
        ? previousAssigneeId
        : undefined,
    );
    if (
      previousAssigneeId !== updated.assigneeId &&
      updated.assigneeId &&
      updated.assigneeId !== userId
    ) {
      await this.notifyAssignee(
        updated.assigneeId,
        userId,
        updated.title,
        workspaceId,
      );
    }
    if (previousTeamId !== updated.teamId && updated.teamId) {
      await this.notifyTeamAssignment(
        updated.teamId,
        userId,
        updated.title,
        workspaceId,
        previousAssigneeId !== updated.assigneeId ? updated.assigneeId : null,
      );
    }

    return updated;
  }

  /** People with tasks:delete can delete any task; creators can delete their own. */
  async remove(id: number, userId: number) {
    const { task, access } = await this.getTaskAccess(id, userId);
    const isCreator = task.creatorId === userId;
    if (!hasPermission(access, 'tasks:delete') && !isCreator) {
      throw new ForbiddenException(
        'You do not have permission to delete this task',
      );
    }

    const deleted = await this.dbService.db.transaction(async (tx) => {
      await tx.delete(schema.timeLogs).where(eq(schema.timeLogs.taskId, id));
      // checklists, comments and activities cascade with the task
      const [deleted] = await tx
        .delete(schema.tasks)
        .where(eq(schema.tasks.id, id))
        .returning();
      return deleted;
    });
    if (deleted) this.announceChange(deleted.workspaceId, 'deleted', deleted);
    return { success: true };
  }

  // --- Checklist Management ---

  /** Loads a checklist that belongs to the given task. */
  private async getChecklistOfTask(taskId: number, checklistId: number) {
    const [checklist] = await this.dbService.db
      .select()
      .from(schema.taskChecklists)
      .where(
        and(
          eq(schema.taskChecklists.id, checklistId),
          eq(schema.taskChecklists.taskId, taskId),
        ),
      );
    if (!checklist) {
      throw new NotFoundException('Checklist not found on this task');
    }
    return checklist;
  }

  private async getItemOfChecklist(checklistId: number, itemId: number) {
    const [item] = await this.dbService.db
      .select()
      .from(schema.taskChecklistItems)
      .where(
        and(
          eq(schema.taskChecklistItems.id, itemId),
          eq(schema.taskChecklistItems.checklistId, checklistId),
        ),
      );
    if (!item) {
      throw new NotFoundException('Checklist item not found');
    }
    return item;
  }

  async addChecklist(taskId: number, userId: number, title?: string) {
    await this.getEditableTask(taskId, userId);

    const [{ count }] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.taskChecklists)
      .where(eq(schema.taskChecklists.taskId, taskId));

    const [cl] = await this.dbService.db
      .insert(schema.taskChecklists)
      .values({
        taskId,
        title: title?.trim() || 'Checklist',
        position: count,
      })
      .returning();

    return { ...cl, items: [] };
  }

  async removeChecklist(taskId: number, checklistId: number, userId: number) {
    await this.getEditableTask(taskId, userId);
    await this.getChecklistOfTask(taskId, checklistId);
    await this.dbService.db
      .delete(schema.taskChecklists)
      .where(eq(schema.taskChecklists.id, checklistId));
    return { success: true };
  }

  async addChecklistItem(
    taskId: number,
    checklistId: number,
    userId: number,
    title: string,
  ) {
    await this.getEditableTask(taskId, userId);
    await this.getChecklistOfTask(taskId, checklistId);

    const [{ count }] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.taskChecklistItems)
      .where(eq(schema.taskChecklistItems.checklistId, checklistId));

    const [item] = await this.dbService.db
      .insert(schema.taskChecklistItems)
      .values({
        checklistId,
        title: title.trim() || 'Checklist item',
        isCompleted: false,
        position: count,
      })
      .returning();

    return item;
  }

  async toggleChecklistItem(
    taskId: number,
    checklistId: number,
    itemId: number,
    userId: number,
    isCompleted: boolean,
  ) {
    await this.getEditableTask(taskId, userId);
    await this.getChecklistOfTask(taskId, checklistId);
    await this.getItemOfChecklist(checklistId, itemId);

    const [updated] = await this.dbService.db
      .update(schema.taskChecklistItems)
      .set({ isCompleted })
      .where(eq(schema.taskChecklistItems.id, itemId))
      .returning();

    return updated;
  }

  async removeChecklistItem(
    taskId: number,
    checklistId: number,
    itemId: number,
    userId: number,
  ) {
    await this.getEditableTask(taskId, userId);
    await this.getChecklistOfTask(taskId, checklistId);
    await this.getItemOfChecklist(checklistId, itemId);
    await this.dbService.db
      .delete(schema.taskChecklistItems)
      .where(eq(schema.taskChecklistItems.id, itemId));
    return { success: true };
  }

  // --- Comment Management ---

  /** Anyone who can see a task can comment on it and @mention workspace teammates. */
  async addComment(
    taskId: number,
    userId: number,
    content: string,
    mentionedUserIds?: number[],
  ) {
    const { task, access } = await this.getTaskAccess(taskId, userId);

    const [comment] = await this.dbService.db
      .insert(schema.taskComments)
      .values({
        taskId,
        userId,
        content: content.trim(),
      })
      .returning();

    const workspaceMembers = await this.dbService.db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
      })
      .from(schema.workspaceMembers)
      .innerJoin(
        schema.users,
        eq(schema.workspaceMembers.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.workspaceMembers.workspaceId, access.id),
          eq(schema.workspaceMembers.status, 'active'),
        ),
      );

    const validMemberMap = new Map(workspaceMembers.map((m) => [m.id, m]));
    const resolvedMentionIds = new Set<number>();
    for (const id of mentionedUserIds ?? []) {
      if (id !== userId && validMemberMap.has(id)) {
        resolvedMentionIds.add(id);
      }
    }

    const lowerContent = content.toLowerCase();
    for (const m of workspaceMembers) {
      if (m.id === userId) continue;
      const nameToken = `@${m.name.trim().toLowerCase()}`;
      const emailToken = `@${m.email.trim().toLowerCase()}`;
      if (
        (m.name.trim() && lowerContent.includes(nameToken)) ||
        (m.email.trim() && lowerContent.includes(emailToken))
      ) {
        resolvedMentionIds.add(m.id);
      }
    }

    if (resolvedMentionIds.size > 0) {
      await this.dbService.db
        .insert(schema.taskMentions)
        .values(
          Array.from(resolvedMentionIds).map((mentionedId) => ({
            taskId,
            userId: mentionedId,
          })),
        )
        .onConflictDoNothing();
    }

    await this.dbService.db.insert(schema.taskActivities).values({
      taskId,
      userId,
      action: 'commented',
      details: {
        commentId: comment.id,
        mentionedUserIds: Array.from(resolvedMentionIds),
      },
    });

    const [user] = await this.dbService.db
      .select({ name: schema.users.name, avatar: schema.users.avatar })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    const actorName = user?.name || 'Teammate';
    const snippet = content.trim().slice(0, 80);

    for (const mentionedId of resolvedMentionIds) {
      await this.notificationsService.createNotification(
        mentionedId,
        `${actorName} mentioned you in task "${task.title}": "${snippet}"`,
        'task_mention',
        access.id,
      );
    }

    const commentWatcherIds = new Set<number>();
    if (task.assigneeId && task.assigneeId !== userId) {
      commentWatcherIds.add(task.assigneeId);
    }
    if (task.creatorId && task.creatorId !== userId) {
      commentWatcherIds.add(task.creatorId);
    }
    for (const watcherId of commentWatcherIds) {
      if (resolvedMentionIds.has(watcherId)) continue;
      await this.notificationsService.createNotification(
        watcherId,
        `${actorName} commented on task "${task.title}": "${snippet}"`,
        'task',
        access.id,
      );
    }

    return {
      ...comment,
      userName: actorName,
      userAvatar: user?.avatar || null,
    };
  }

  /** Authors delete their own comments; people who can edit every task moderate the rest. */
  async removeComment(taskId: number, commentId: number, userId: number) {
    const { access } = await this.getTaskAccess(taskId, userId);

    const [comment] = await this.dbService.db
      .select()
      .from(schema.taskComments)
      .where(
        and(
          eq(schema.taskComments.id, commentId),
          eq(schema.taskComments.taskId, taskId),
        ),
      );

    if (!comment) throw new NotFoundException('Comment not found');
    if (comment.userId !== userId && !hasPermission(access, 'tasks:edit_all')) {
      throw new ForbiddenException(
        'Cannot delete comment created by another user',
      );
    }

    await this.dbService.db
      .delete(schema.taskComments)
      .where(eq(schema.taskComments.id, commentId));
    return { success: true };
  }
}
