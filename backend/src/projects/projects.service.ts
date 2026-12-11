import { DONE_TASK_STATUS_ALIASES } from '../tasks/task-status.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import { eq, desc, and, inArray, or, sql } from 'drizzle-orm';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasPermission,
} from '../workspaces/workspace-access.js';
import { WorkspacePermission } from '../workspaces/workspace-permissions.js';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
  ) {}

  /** Project ids the user is linked to: as manager, project member, or through a team. */
  private async linkedProjectIds(workspaceId: number, userId: number) {
    const myTeams = this.dbService.db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.workspaceId, workspaceId),
          or(
            eq(schema.teams.leadId, userId),
            eq(schema.teams.managerId, userId),
          ),
        ),
      );
    const myTeamMemberships = this.dbService.db
      .select({ id: schema.teamMembers.teamId })
      .from(schema.teamMembers)
      .where(eq(schema.teamMembers.userId, userId));
    const myProjects = this.dbService.db
      .select({ id: schema.projectMembers.projectId })
      .from(schema.projectMembers)
      .where(eq(schema.projectMembers.userId, userId));

    const rows = await this.dbService.db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.workspaceId, workspaceId),
          or(
            eq(schema.projects.managerId, userId),
            inArray(schema.projects.id, myProjects),
            inArray(schema.projects.teamId, myTeams),
            inArray(schema.projects.teamId, myTeamMemberships),
          ),
        ),
      );
    return rows.map((r) => r.id);
  }

  /**
   * Loads a project the caller may see (projects:read_all, or linked to the project) and
   * enforces an optional permission in the project's workspace.
   */
  async getProjectAccess(
    projectId: number,
    userId: number,
    permission?: WorkspacePermission,
  ) {
    const [project] = await this.dbService.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, projectId));
    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    const access = await this.workspacesService.requireAccess(
      userId,
      project.workspaceId,
    );
    if (
      !hasPermission(access, 'projects:read_all') &&
      !(await this.linkedProjectIds(access.id, userId)).includes(project.id)
    ) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }
    if (permission && !hasPermission(access, permission)) {
      throw new ForbiddenException(
        `Insufficient workspace permissions. Required: ${permission}`,
      );
    }
    return { project, access };
  }

  async create(dto: CreateProjectDto, userId: number, access: WorkspaceAccess) {
    const workspaceId = access.id;
    const managerId = dto.managerId || userId;
    const memberIds = dto.assignedUserIds || dto.memberIds || [];
    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      teamId: dto.teamId,
      assigneeId: managerId,
    });
    await this.workspacesService.assertMembers(workspaceId, memberIds);

    const projectId = await this.dbService.db.transaction(async (tx) => {
      const [project] = await tx
        .insert(schema.projects)
        .values({
          name: dto.name.trim(),
          description: dto.description || null,
          teamId: dto.teamId || null,
          workspaceId,
          managerId,
          status: dto.status || 'active',
        })
        .returning();

      // The creator is always on the team; the manager gets the manager role.
      const members = new Set([...memberIds, userId]);
      await tx.insert(schema.projectMembers).values(
        [...members].map((uid) => ({
          projectId: project.id,
          userId: uid,
          role: uid === managerId ? 'manager' : 'member',
        })),
      );
      return project.id;
    });

    return this.findOne(projectId, access, userId);
  }

  private visibleTaskScope(access: WorkspaceAccess, userId: number) {
    return and(
      eq(schema.tasks.workspaceId, access.id),
      hasPermission(access, 'tasks:read_all')
        ? undefined
        : or(
            eq(schema.tasks.assigneeId, userId),
            eq(schema.tasks.creatorId, userId),
          ),
    );
  }

  private completedTaskCount() {
    const done = inArray(
      sql`lower(btrim(${schema.tasks.status}))`,
      DONE_TASK_STATUS_ALIASES,
    );
    return sql<number>`count(*) filter (where ${done})::int`;
  }

  async findAll(access: WorkspaceAccess, userId: number) {
    const visibleIds = hasPermission(access, 'projects:read_all')
      ? undefined
      : await this.linkedProjectIds(access.id, userId);

    const projectList = await this.dbService.db
      .select()
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.workspaceId, access.id),
          visibleIds ? inArray(schema.projects.id, visibleIds) : undefined,
        ),
      )
      .orderBy(desc(schema.projects.createdAt));

    const projectIds = projectList.map((p) => p.id);
    const taskCounts = await this.dbService.db
      .select({
        projectId: schema.tasks.projectId,
        total: sql<number>`count(*)::int`,
        completed: this.completedTaskCount(),
      })
      .from(schema.tasks)
      .where(
        and(
          inArray(schema.tasks.projectId, projectIds),
          this.visibleTaskScope(access, userId),
        ),
      )
      .groupBy(schema.tasks.projectId);
    const members = await this.dbService.db
      .select({
        projectId: schema.projectMembers.projectId,
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        avatar: schema.users.avatar,
        role: schema.projectMembers.role,
      })
      .from(schema.projectMembers)
      .innerJoin(
        schema.users,
        eq(schema.projectMembers.userId, schema.users.id),
      )
      .where(inArray(schema.projectMembers.projectId, projectIds));

    const countsByProject = new Map(taskCounts.map((c) => [c.projectId, c]));
    return projectList.map((p) => {
      const counts = countsByProject.get(p.id);
      const total = counts?.total ?? 0;
      const completed = counts?.completed ?? 0;
      return {
        ...p,
        totalTasks: total,
        completedTasks: completed,
        progress: total > 0 ? Math.round((completed / total) * 100) : 0,
        members: members.filter((m) => m.projectId === p.id),
      };
    });
  }

  async findOne(id: number, access: WorkspaceAccess, userId: number) {
    const [project] = await this.dbService.db
      .select()
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.id, id),
          eq(schema.projects.workspaceId, access.id),
        ),
      );

    if (!project) {
      throw new NotFoundException(`Project with ID ${id} not found`);
    }

    const pMembers = await this.dbService.db
      .select({
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        avatar: schema.users.avatar,
        role: schema.projectMembers.role,
      })
      .from(schema.projectMembers)
      .innerJoin(
        schema.users,
        eq(schema.projectMembers.userId, schema.users.id),
      )
      .where(eq(schema.projectMembers.projectId, id));

    const [counts] = await this.dbService.db
      .select({
        total: sql<number>`count(*)::int`,
        completed: this.completedTaskCount(),
      })
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.projectId, id),
          this.visibleTaskScope(access, userId),
        ),
      );
    const total = counts?.total ?? 0;
    const completed = counts?.completed ?? 0;

    return {
      ...project,
      members: pMembers,
      totalTasks: total,
      completedTasks: completed,
      progress: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }

  async update(
    id: number,
    access: WorkspaceAccess,
    userId: number,
    dto: UpdateProjectDto,
  ) {
    const workspaceId = access.id;
    await this.workspacesService.assertReferencesInWorkspace(workspaceId, {
      teamId: dto.teamId,
      assigneeId: dto.managerId,
    });
    if (dto.assignedUserIds) {
      await this.workspacesService.assertMembers(
        workspaceId,
        dto.assignedUserIds,
      );
    }

    const updateData: Partial<typeof schema.projects.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (dto.name !== undefined) {
      if (!dto.name?.trim())
        throw new BadRequestException('Project name cannot be empty');
      updateData.name = dto.name.trim();
    }
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.teamId !== undefined) updateData.teamId = dto.teamId;
    if (dto.managerId !== undefined) updateData.managerId = dto.managerId;
    if (dto.status !== undefined) updateData.status = dto.status;

    await this.dbService.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.projects)
        .set(updateData)
        .where(eq(schema.projects.id, id))
        .returning();

      if (!updated)
        throw new NotFoundException(`Project with ID ${id} not found`);
      if (dto.assignedUserIds) {
        await tx
          .delete(schema.projectMembers)
          .where(eq(schema.projectMembers.projectId, id));
        if (dto.assignedUserIds.length > 0) {
          await tx.insert(schema.projectMembers).values(
            [...new Set(dto.assignedUserIds)].map((uid) => ({
              projectId: id,
              userId: uid,
              role: uid === updated.managerId ? 'manager' : 'member',
            })),
          );
        }
      }
    });

    return this.findOne(id, access, userId);
  }

  async assignMember(
    projectId: number,
    access: WorkspaceAccess,
    actorId: number,
    userId: number,
    role: string = 'member',
  ) {
    await this.workspacesService.assertMembers(access.id, [userId]);

    await this.dbService.db
      .insert(schema.projectMembers)
      .values({ projectId, userId, role })
      .onConflictDoUpdate({
        target: [schema.projectMembers.projectId, schema.projectMembers.userId],
        set: { role },
      });
    return this.findOne(projectId, access, actorId);
  }

  async removeMember(projectId: number, userId: number) {
    await this.dbService.db
      .delete(schema.projectMembers)
      .where(
        and(
          eq(schema.projectMembers.projectId, projectId),
          eq(schema.projectMembers.userId, userId),
        ),
      );

    return { success: true };
  }

  /** Deletes the project. Its tasks, sprints, boards, files and documents are kept, unlinked. */
  async remove(id: number, workspaceId: number) {
    await this.dbService.db.transaction(async (tx) => {
      await tx
        .update(schema.tasks)
        .set({ projectId: null })
        .where(eq(schema.tasks.projectId, id));
      await tx
        .update(schema.sprints)
        .set({ projectId: null, workspaceId })
        .where(eq(schema.sprints.projectId, id));
      await tx
        .update(schema.boards)
        .set({ projectId: null })
        .where(eq(schema.boards.projectId, id));
      await tx
        .update(schema.files)
        .set({ projectId: null })
        .where(eq(schema.files.projectId, id));
      await tx
        .update(schema.documents)
        .set({ projectId: null })
        .where(eq(schema.documents.projectId, id));
      await tx
        .update(schema.timeLogs)
        .set({ projectId: null })
        .where(eq(schema.timeLogs.projectId, id));
      await tx
        .delete(schema.projectMembers)
        .where(eq(schema.projectMembers.projectId, id));
      await tx.delete(schema.projects).where(eq(schema.projects.id, id));
    });
    return { success: true };
  }
}
