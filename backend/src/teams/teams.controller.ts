import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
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
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('teams')
@UseGuards(AuthGuard, WorkspaceGuard)
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Post()
  @RequirePermission('teams:manage')
  create(
    @Body() dto: CreateTeamDto,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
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
    const { access } = await this.teamsService.getTeamAccess(
      id,
      req.user.sub,
      'teams:manage',
    );
    return this.teamsService.update(id, access.id, dto);
  }

  @Post(':id/members')
  async addMember(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: TeamMemberDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.teamsService.getTeamAccess(
      id,
      req.user.sub,
      'teams:manage',
    );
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
    await this.teamsService.getTeamAccess(id, req.user.sub, 'teams:manage');
    return this.teamsService.removeMember(id, userId);
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.teamsService.getTeamAccess(id, req.user.sub, 'teams:manage');
    return this.teamsService.remove(id);
  }
}
