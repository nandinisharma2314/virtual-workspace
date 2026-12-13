import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateTeamDto } from './dto/create-team.dto.js';
import { UpdateTeamDto } from './dto/update-team.dto.js';
import { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';
import { eq, desc, and, inArray } from 'drizzle-orm';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { WorkspacePermission } from '../workspaces/workspace-permissions.js';

@Injectable()
export class TeamsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
  ) {}

  /** Loads a team and checks the caller's membership (and permission) in its workspace. */
  async getTeamAccess(
    teamId: number,
    userId: number,
    permission?: WorkspacePermission,
  ) {
    const [team] = await this.dbService.db
      .select()
      .from(schema.teams)
      .where(eq(schema.teams.id, teamId));
    if (!team) {
      throw new NotFoundException(`Team with ID ${teamId} not found`);
    }
    const access = await this.workspacesService.requireAccess(
      userId,
      team.workspaceId,
      ...(permission ? [permission] : []),
    );
    return { team, access };
  }

  async create(dto: CreateTeamDto, workspaceId: number) {
    await this.workspacesService.assertMembers(
      workspaceId,
      [dto.leadId, dto.managerId].filter((id): id is number => Boolean(id)),
    );

    const [team] = await this.dbService.db
      .insert(schema.teams)
      .values({
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        workspaceId,
        leadId: dto.leadId || null,
        managerId: dto.managerId || null,
      })
      .returning();
    return { ...team, members: [], memberCount: 0 };
  }

  private async membersOf(teamIds: number[]) {
    return this.dbService.db
      .select({
        teamId: schema.teamMembers.teamId,
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        avatar: schema.users.avatar,
        role: schema.teamMembers.role,
      })
      .from(schema.teamMembers)
      .innerJoin(schema.users, eq(schema.teamMembers.userId, schema.users.id))
      .where(inArray(schema.teamMembers.teamId, teamIds))
      .orderBy(schema.users.name);
  }

  async findAll(workspaceId: number) {
    const teams = await this.dbService.db
      .select()
      .from(schema.teams)
      .where(eq(schema.teams.workspaceId, workspaceId))
      .orderBy(desc(schema.teams.createdAt));

    const members = await this.membersOf(teams.map((t) => t.id));
    return teams.map((team) => {
      const teamMembers = members.filter((m) => m.teamId === team.id);
      return { ...team, members: teamMembers, memberCount: teamMembers.length };
    });
  }

  async findOne(id: number) {
    const [team] = await this.dbService.db
      .select()
      .from(schema.teams)
      .where(eq(schema.teams.id, id));
    if (!team) {
      throw new NotFoundException(`Team with ID ${id} not found`);
    }
    const members = await this.membersOf([id]);
    return { ...team, members, memberCount: members.length };
  }

  async update(id: number, workspaceId: number, dto: UpdateTeamDto) {
    await this.workspacesService.assertMembers(
      workspaceId,
      [dto.leadId, dto.managerId].filter(
        (v): v is number => typeof v === 'number',
      ),
    );

    const updateData: Partial<typeof schema.teams.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (dto.name !== undefined) {
      if (!dto.name.trim())
        throw new BadRequestException('Team name cannot be empty');
      updateData.name = dto.name.trim();
    }
    if (dto.description !== undefined)
      updateData.description = dto.description.trim() || null;
    if (dto.leadId !== undefined) updateData.leadId = dto.leadId;
    if (dto.managerId !== undefined) updateData.managerId = dto.managerId;

    await this.dbService.db
      .update(schema.teams)
      .set(updateData)
      .where(eq(schema.teams.id, id));
    return this.findOne(id);
  }

  async addMember(
    teamId: number,
    workspaceId: number,
    userId: number,
    role = 'member',
  ) {
    await this.workspacesService.assertMembers(workspaceId, [userId]);

    const [existing] = await this.dbService.db
      .select({ id: schema.teamMembers.id })
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, userId),
        ),
      );

    if (existing) {
      await this.dbService.db
        .update(schema.teamMembers)
        .set({ role })
        .where(eq(schema.teamMembers.id, existing.id));
    } else {
      await this.dbService.db
        .insert(schema.teamMembers)
        .values({ teamId, userId, role });
    }
    return this.findOne(teamId);
  }

  async removeMember(teamId: number, userId: number) {
    const removed = await this.dbService.db
      .delete(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, userId),
        ),
      )
      .returning({ id: schema.teamMembers.id });
    if (removed.length === 0) {
      throw new NotFoundException('That person is not on this team');
    }
    return this.findOne(teamId);
  }

  /** Deletes the team; projects, channels, files, meetings and messages are unlinked, not deleted. */
  async remove(id: number) {
    await this.dbService.db.transaction(async (tx) => {
      await tx
        .update(schema.projects)
        .set({ teamId: null })
        .where(eq(schema.projects.teamId, id));
      await tx
        .update(schema.channels)
        .set({ teamId: null })
        .where(eq(schema.channels.teamId, id));
      await tx
        .update(schema.files)
        .set({ teamId: null })
        .where(eq(schema.files.teamId, id));
      await tx
        .update(schema.meetings)
        .set({ teamId: null })
        .where(eq(schema.meetings.teamId, id));
      await tx
        .update(schema.messages)
        .set({ teamId: null })
        .where(eq(schema.messages.teamId, id));
      await tx
        .update(schema.tasks)
        .set({ teamId: null })
        .where(eq(schema.tasks.teamId, id));
      await tx
        .delete(schema.teamMembers)
        .where(eq(schema.teamMembers.teamId, id));
      await tx.delete(schema.teams).where(eq(schema.teams.id, id));
    });
    return { success: true };
  }
}
