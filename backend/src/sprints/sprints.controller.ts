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
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { SprintsService } from './sprints.service.js';
import {
  AssignSprintTasksDto,
  CompleteSprintDto,
  CreateSprintDto,
  StartSprintDto,
} from './dto/create-sprint.dto.js';
import { UpdateSprintDto } from './dto/update-sprint.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('sprints')
@UseGuards(AuthGuard, WorkspaceGuard)
export class SprintsController {
  constructor(
    private readonly sprintsService: SprintsService,
    private readonly workspacesService: WorkspacesService,
  ) {}

  @Post()
  @RequirePermission('sprints:manage')
  create(
    @Body() dto: CreateSprintDto,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.sprintsService.create(dto, workspace);
  }

  @Get('backlog')
  @RequireWorkspace()
  getBacklog(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.sprintsService.getBacklog(workspace, req.user.sub);
  }

  @Get()
  @RequireWorkspace()
  findAll(@CurrentWorkspace() workspace: WorkspaceAccess) {
    return this.sprintsService.findAll(workspace);
  }

  @Get(':id')
  async findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    const { sprint } = await this.sprintsService.getSprintAccess(
      id,
      req.user.sub,
    );
    return sprint;
  }

  /** Adds tasks to a sprint. Sprint id 0 moves them back to the backlog of the current workspace. */
  @Post(':id/tasks')
  async assignTasks(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: AssignSprintTasksDto,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace?: WorkspaceAccess,
  ) {
    if (id === 0) {
      if (!workspace) {
        throw new BadRequestException(
          'Workspace context (x-workspace-id header) is required',
        );
      }
      await this.workspacesService.requireAccess(
        req.user.sub,
        workspace.id,
        'sprints:manage',
      );
      return this.sprintsService.assignTasksToSprint(
        workspace.id,
        null,
        dto.taskIds,
      );
    }
    const { access } = await this.sprintsService.getSprintAccess(
      id,
      req.user.sub,
      'sprints:manage',
    );
    return this.sprintsService.assignTasksToSprint(access.id, id, dto.taskIds);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/start')
  async startSprint(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: StartSprintDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.sprintsService.getSprintAccess(
      id,
      req.user.sub,
      'sprints:manage',
    );
    return this.sprintsService.startSprint(id, access.id, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/complete')
  async completeSprint(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: CompleteSprintDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.sprintsService.getSprintAccess(
      id,
      req.user.sub,
      'sprints:manage',
    );
    return this.sprintsService.completeSprint(
      id,
      access.id,
      dto.rolloverToSprintId,
    );
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateSprintDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { access } = await this.sprintsService.getSprintAccess(
      id,
      req.user.sub,
      'sprints:manage',
    );
    return this.sprintsService.update(id, access.id, dto);
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.sprintsService.getSprintAccess(
      id,
      req.user.sub,
      'sprints:manage',
    );
    return this.sprintsService.remove(id);
  }
}
