import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  ForbiddenException,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { TeamsService } from './teams.service.js';
import { CreateTeamDto, TeamMemberDto } from './dto/create-team.dto.js';
import { UpdateTeamDto } from './dto/update-team.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import {
  hasPermission,
  type WorkspaceAccess,
} from '../workspaces/workspace-access.js';

@Controller('teams')
@UseGuards(AuthGuard, WorkspaceGuard)
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  private isAdminOrOwner(access: WorkspaceAccess) {
    return hasPermission(access, 'workspace:manage');
  }

  private assertCanManageTeam(
    access: WorkspaceAccess,
    managerId: number | null | undefined,
    userId: number,
  ) {
    if (this.isAdminOrOwner(access)) return;
    if (managerId !== userId) {
      throw new ForbiddenException(
        'Only the workspace owner, users with the teams:manage permission, or the reporting manager of this team can manage it',
      );
    }
  }

  @Post()
  @RequirePermission('teams:manage')
  create(
    @Body() dto: CreateTeamDto,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Req() req: AuthenticatedRequest,
  ) {
    if (!this.isAdminOrOwner(workspace)) {
      if (dto.managerId && dto.managerId !== req.user.sub) {
        throw new ForbiddenException(
          'Managers can only create teams under their own management',
        );
      }
      dto = { ...dto, managerId: req.user.sub };
    }
    return this.teamsService.create(dto, workspace.id);
  }

  @Get()
  @RequireWorkspace()
  findAll(@CurrentWorkspace() workspace: WorkspaceAccess) {
    return this.teamsService.findAll(workspace.id);
  }

  @Get(':id')
  async findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.teamsService.getTeamAccess(id, req.user.sub);
    return this.teamsService.findOne(id);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateTeamDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { team, access } = await this.teamsService.getTeamAccess(
      id,
      req.user.sub,
      'teams:manage',
    );
    this.assertCanManageTeam(access, team.managerId, req.user.sub);
    if (
      !this.isAdminOrOwner(access) &&
      dto.managerId !== undefined &&
      dto.managerId !== req.user.sub
    ) {
      throw new ForbiddenException(
        'Only the workspace owner or users with the teams:manage permission can reassign a team to another manager',
      );
    }
    return this.teamsService.update(id, access.id, dto);
  }

  @Post(':id/members')
  async addMember(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: TeamMemberDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { team, access } = await this.teamsService.getTeamAccess(
      id,
      req.user.sub,
      'teams:manage',
    );
    this.assertCanManageTeam(access, team.managerId, req.user.sub);
    return this.teamsService.addMember(
      id,
      access.id,
      dto.userId,
      dto.role?.trim() || 'member',
    );
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @Param('id', ParseIdPipe) id: number,
    @Param('userId', ParseIdPipe) userId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    const { team, access } = await this.teamsService.getTeamAccess(
      id,
      req.user.sub,
      'teams:manage',
    );
    this.assertCanManageTeam(access, team.managerId, req.user.sub);
    return this.teamsService.removeMember(id, userId);
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    const { team, access } = await this.teamsService.getTeamAccess(
      id,
      req.user.sub,
      'teams:manage',
    );
    this.assertCanManageTeam(access, team.managerId, req.user.sub);
    return this.teamsService.remove(id);
  }
}
