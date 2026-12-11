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
import { ProjectsService } from './projects.service.js';
import {
  AssignProjectMemberDto,
  CreateProjectDto,
} from './dto/create-project.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('projects')
@UseGuards(AuthGuard, WorkspaceGuard)
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @RequirePermission('projects:create')
  create(
    @Body() dto: CreateProjectDto,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.projectsService.create(dto, req.user.sub, workspace);
  }

  @Get()
  @RequireWorkspace()
  findAll(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.projectsService.findAll(workspace, req.user.sub);
  }

  @Get(':id')
  async findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.projectsService.getProjectAccess(
      id,
      req.user.sub,
    );
    return this.projectsService.findOne(id, access, req.user.sub);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateProjectDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.projectsService.getProjectAccess(
      id,
      req.user.sub,
      'projects:edit',
    );
    return this.projectsService.update(id, access, req.user.sub, dto);
  }

  @Post(':id/members')
  async assignMember(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: AssignProjectMemberDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.projectsService.getProjectAccess(
      id,
      req.user.sub,
      'projects:assign',
    );
    return this.projectsService.assignMember(
      id,
      access,
      req.user.sub,
      dto.userId,
      dto.role?.trim() || 'member',
    );
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @Param('id', ParseIdPipe) id: number,
    @Param('userId', ParseIdPipe) targetUserId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.projectsService.getProjectAccess(
      id,
      req.user.sub,
      'projects:assign',
    );
    return this.projectsService.removeMember(id, targetUserId);
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.projectsService.getProjectAccess(
      id,
      req.user.sub,
      'projects:delete',
    );
    return this.projectsService.remove(id, access.id);
  }
}
