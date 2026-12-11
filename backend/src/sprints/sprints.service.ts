import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateSprintDto, StartSprintDto } from './dto/create-sprint.dto.js';
import { UpdateSprintDto } from './dto/update-sprint.dto.js';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import { eq, and, desc, isNull, inArray, or, ne } from 'drizzle-orm';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';
import { isDoneStatus } from '../tasks/task-status.js';

@Injectable()
export class SprintsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
  ) {}

  /** Sprints of a workspace, including older sprints linked only through their project. */
  private inWorkspace(workspaceId: number) {
    const workspaceProjects = this.dbService.db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(eq(schema.projects.workspaceId, workspaceId));
    return or(
      eq(schema.sprints.workspaceId, workspaceId),
      and(
        isNull(schema.sprints.workspaceId),
        inArray(schema.sprints.projectId, workspaceProjects),
      ),
    );
  }

  /** Loads a sprint and checks the caller's membership (and permissions) in its workspace. */
  async getSprintAccess(
    sprintId: number,
    userId: number,
    ...permissions: ['sprints:manage'] | []
  ) {
    const [row] = await this.dbService.db
      .select({
        sprint: schema.sprints,
        projectWorkspaceId: schema.projects.workspaceId,
      })
      .from(schema.sprints)
      .leftJoin(
        schema.projects,
        eq(schema.sprints.projectId, schema.projects.id),
      )
      .where(eq(schema.sprints.id, sprintId));
    if (!row) {
      throw new NotFoundException(`Sprint with ID ${sprintId} not found`);
    }
    const workspaceId = row.sprint.workspaceId ?? row.projectWorkspaceId;
    const access = await this.workspacesService.requireAccess(
      userId,
      workspaceId,
      ...permissions,
    );
    return { sprint: row.sprint, access };
  }

  /** An end date before the start date is refused. */
  private assertDateOrder(
    start: Date | string | null | undefined,
    end: Date | string | null | undefined,
  ) {
    if (start && end && new Date(end) < new Date(start)) {
      throw new BadRequestException(
        'The sprint end date must be on or after its start date',
      );
    }
  }

  private async getSprintInWorkspace(sprintId: number, workspaceId: number) {
    const [sprint] = await this.dbService.db
      .select()
      .from(schema.sprints)
      .where(
        and(eq(schema.sprints.id, sprintId), this.inWorkspace(workspaceId)),
      );
    if (!sprint) {
      throw new NotFoundException('Sprint not found');
    }
    return sprint;
  }

  async create(dto: CreateSprintDto, access: WorkspaceAccess) {
    this.assertDateOrder(dto.startDate, dto.endDate);
    await this.workspacesService.assertReferencesInWorkspace(access.id, {
      projectId: dto.projectId,
    });
    if (dto.status === 'active') {
      await this.assertNoOtherActiveSprint(access.id);
    }

    const [newSprint] = await this.dbService.db
      .insert(schema.sprints)
      .values({
        name: dto.name.trim(),
        status: dto.status || 'planned',
        goal: dto.goal?.trim() || null,
        sprintNumber: dto.sprintNumber ?? null,
        projectId: dto.projectId || null,
        workspaceId: access.id,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
      })
      .returning();
    return newSprint;
  }

  async findAll(access: WorkspaceAccess) {
    const sprintList = await this.dbService.db
      .select()
      .from(schema.sprints)
      .where(this.inWorkspace(access.id))
      .orderBy(desc(schema.sprints.id));

    const sprintTasks = await this.dbService.db
      .select({
        sprintId: schema.tasks.sprintId,
        status: schema.tasks.status,
        storyPoints: schema.tasks.storyPoints,
        estimatedHours: schema.tasks.estimatedHours,
      })
      .from(schema.tasks)
      .where(
        inArray(
          schema.tasks.sprintId,
          sprintList.map((s) => s.id),
        ),
      );

    return sprintList.map((sprint) => {
      const tasks = sprintTasks.filter((t) => t.sprintId === sprint.id);
      const points = (t: (typeof tasks)[number]) =>
        t.storyPoints || t.estimatedHours || 0;
      const done = tasks.filter((t) => isDoneStatus(t.status));

      return {
        ...sprint,
        totalTasks: tasks.length,
        completedTasks: done.length,
        totalPoints: tasks.reduce((acc, t) => acc + points(t), 0),
        completedPoints: done.reduce((acc, t) => acc + points(t), 0),
      };
    });
  }

  /** Tasks without a sprint; members without tasks:read_all only see their own. */
  async getBacklog(access: WorkspaceAccess, userId: number) {
    return this.dbService.db
      .select({
        id: schema.tasks.id,
        title: schema.tasks.title,
        description: schema.tasks.description,
        status: schema.tasks.status,
        priority: schema.tasks.priority,
        projectId: schema.tasks.projectId,
        workspaceId: schema.tasks.workspaceId,
        sprintId: schema.tasks.sprintId,
        assigneeId: schema.tasks.assigneeId,
        storyPoints: schema.tasks.storyPoints,
        estimatedHours: schema.tasks.estimatedHours,
        issueType: schema.tasks.issueType,
        coverColor: schema.tasks.coverColor,
        dueDate: schema.tasks.dueDate,
        createdAt: schema.tasks.createdAt,
        assigneeName: schema.users.name,
        assigneeAvatar: schema.users.avatar,
      })
      .from(schema.tasks)
      .leftJoin(schema.users, eq(schema.tasks.assigneeId, schema.users.id))
      .where(
        and(
          eq(schema.tasks.workspaceId, access.id),
          isNull(schema.tasks.sprintId),
          hasPermission(access, 'tasks:read_all')
            ? undefined
            : eq(schema.tasks.assigneeId, userId),
        ),
      )
      .orderBy(desc(schema.tasks.createdAt));
  }

  /** Moves tasks into a sprint, or to the backlog when sprintId is null. */
  async assignTasksToSprint(
    workspaceId: number,
    sprintId: number | null,
    taskIds: number[],
  ) {
    const ids = [...new Set(taskIds)];
    if (ids.length === 0) return { count: 0, sprintId };

    const found = await this.dbService.db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(
        and(
          inArray(schema.tasks.id, ids),
          eq(schema.tasks.workspaceId, workspaceId),
        ),
      );
    if (found.length !== ids.length) {
      throw new BadRequestException(
        'Some tasks do not belong to this workspace',
      );
    }

    await this.dbService.db
      .update(schema.tasks)
      .set({ sprintId, updatedAt: new Date() })
      .where(inArray(schema.tasks.id, ids));

    return { count: ids.length, sprintId };
  }

  private async assertNoOtherActiveSprint(
    workspaceId: number,
    exceptSprintId?: number,
  ) {
    const [active] = await this.dbService.db
      .select({ id: schema.sprints.id, name: schema.sprints.name })
      .from(schema.sprints)
      .where(
        and(
          this.inWorkspace(workspaceId),
          eq(schema.sprints.status, 'active'),
          exceptSprintId ? ne(schema.sprints.id, exceptSprintId) : undefined,
        ),
      )
      .limit(1);
    if (active) {
      throw new ConflictException(
        `Complete the active sprint "${active.name}" before starting another one`,
      );
    }
  }

  /**
   * Starts a planned sprint; fields that aren't sent keep their current values. Starting an
   * active sprint changes nothing, and completed sprints can't be restarted.
   */
  async startSprint(
    sprintId: number,
    workspaceId: number,
    dto: StartSprintDto,
  ) {
    const sprint = await this.getSprintInWorkspace(sprintId, workspaceId);
    if (sprint.status === 'completed') {
      throw new ConflictException('This sprint is already completed');
    }
    if (sprint.status === 'active') {
      return sprint;
    }
    this.assertDateOrder(
      dto.startDate ?? new Date(),
      dto.endDate ?? sprint.endDate,
    );
    await this.assertNoOtherActiveSprint(workspaceId, sprintId);

    const [updated] = await this.dbService.db
      .update(schema.sprints)
      .set({
        status: 'active',
        startDate: dto.startDate ? new Date(dto.startDate) : new Date(),
        ...(dto.endDate ? { endDate: new Date(dto.endDate) } : {}),
        ...(dto.goal !== undefined ? { goal: dto.goal.trim() || null } : {}),
        workspaceId,
        updatedAt: new Date(),
      })
      .where(eq(schema.sprints.id, sprintId))
      .returning();

    return updated;
  }

  async completeSprint(
    sprintId: number,
    workspaceId: number,
    rolloverToSprintId?: number,
  ) {
    const sprint = await this.getSprintInWorkspace(sprintId, workspaceId);
    if (sprint.status !== 'active') {
      throw new ConflictException(
        sprint.status === 'completed'
          ? 'This sprint is already completed'
          : 'Start the sprint before completing it',
      );
    }
    if (rolloverToSprintId) {
      if (rolloverToSprintId === sprintId) {
        throw new BadRequestException(
          'Choose a different sprint to roll tasks over to',
        );
      }
      const [target] = await this.dbService.db
        .select({ id: schema.sprints.id, status: schema.sprints.status })
        .from(schema.sprints)
        .where(
          and(
            eq(schema.sprints.id, rolloverToSprintId),
            this.inWorkspace(workspaceId),
          ),
        );
      if (!target || target.status === 'completed') {
        throw new BadRequestException(
          'Rollover sprint must be an open sprint in this workspace',
        );
      }
    }

    return this.dbService.db.transaction(async (tx) => {
      const sprintTasks = await tx
        .select({ id: schema.tasks.id, status: schema.tasks.status })
        .from(schema.tasks)
        .where(eq(schema.tasks.sprintId, sprintId));
      const incompleteIds = sprintTasks
        .filter((t) => !isDoneStatus(t.status))
        .map((t) => t.id);

      // Unfinished work rolls over to the chosen sprint or back to the backlog.
      await tx
        .update(schema.tasks)
        .set({ sprintId: rolloverToSprintId || null, updatedAt: new Date() })
        .where(inArray(schema.tasks.id, incompleteIds));

      const [updated] = await tx
        .update(schema.sprints)
        .set({ status: 'completed', workspaceId, updatedAt: new Date() })
        .where(eq(schema.sprints.id, sprintId))
        .returning();

      return {
        ...updated,
        sprint: updated,
        rolloverCount: incompleteIds.length,
        rolloverTarget: rolloverToSprintId || 'backlog',
      };
    });
  }

  async update(id: number, workspaceId: number, dto: UpdateSprintDto) {
    const existing = await this.getSprintInWorkspace(id, workspaceId);
    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      projectId: dto.projectId,
    });
    if (
      dto.status !== undefined &&
      dto.status !== 'completed' &&
      existing.status === 'completed'
    ) {
      throw new ConflictException('Completed sprints cannot be reopened');
    }
    if (dto.status === 'active') {
      await this.assertNoOtherActiveSprint(workspaceId, id);
    }
    this.assertDateOrder(
      dto.startDate !== undefined ? dto.startDate : existing.startDate,
      dto.endDate !== undefined ? dto.endDate : existing.endDate,
    );

    const updateData: Partial<typeof schema.sprints.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (dto.name !== undefined) {
      if (!dto.name.trim())
        throw new BadRequestException('Sprint name cannot be empty');
      updateData.name = dto.name.trim();
    }
    if (dto.status !== undefined) updateData.status = dto.status;
    if (dto.goal !== undefined) updateData.goal = dto.goal.trim() || null;
    if (dto.sprintNumber !== undefined)
      updateData.sprintNumber = dto.sprintNumber;
    if (dto.projectId !== undefined)
      updateData.projectId = dto.projectId || null;
    if (dto.startDate !== undefined)
      updateData.startDate = dto.startDate ? new Date(dto.startDate) : null;
    if (dto.endDate !== undefined)
      updateData.endDate = dto.endDate ? new Date(dto.endDate) : null;

    const [updated] = await this.dbService.db
      .update(schema.sprints)
      .set(updateData)
      .where(eq(schema.sprints.id, id))
      .returning();
    return updated;
  }

  async remove(id: number) {
    await this.dbService.db.transaction(async (tx) => {
      // Tasks go back to the backlog
      await tx
        .update(schema.tasks)
        .set({ sprintId: null })
        .where(eq(schema.tasks.sprintId, id));
      await tx.delete(schema.sprints).where(eq(schema.sprints.id, id));
    });
    return { success: true };
  }
}
