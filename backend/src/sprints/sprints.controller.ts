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
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('sprints')
@UseGuards(AuthGuard, WorkspaceGuard)
export class SprintsController {
  constructor(private readonly sprintsService: SprintsService) {}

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

  /** Moves tasks back to the current workspace's backlog. */
  @Post('backlog/tasks')
  @RequireWorkspace()
  @RequirePermission('sprints:manage')
  assignBacklogTasks(
    @Body() dto: AssignSprintTasksDto,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.sprintsService.assignTasksToSprint(
      workspace.id,
      null,
      dto.taskIds,
    );
  }

  /** Adds tasks to a sprint. */
  @Post(':id/tasks')
  async assignTasks(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: AssignSprintTasksDto,
    @Req() req: AuthenticatedRequest,
  ) {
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
