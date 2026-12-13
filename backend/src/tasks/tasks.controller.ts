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
  Query,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { TasksService } from './tasks.service.js';
import {
  ChecklistDto,
  ChecklistItemDto,
  CreateTaskDto,
  TaskCommentDto,
  ToggleChecklistItemDto,
} from './dto/create-task.dto.js';
import { UpdateTaskDto } from './dto/update-task.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';
import { isValidId } from '../common/validation.js';
import { normalizeTaskStatus } from './task-status.js';

function optionalId(value?: string) {
  const parsed = Number(value);
  return value !== undefined && value !== '' && isValidId(parsed)
    ? parsed
    : undefined;
}

function optionalCount(value?: string) {
  const parsed = Number(value);
  return value && Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function optionalDate(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Collection routes act on the workspace in x-workspace-id; routes with a task id act on that
 * task's own workspace, after checking the caller's membership and permissions there.
 */
@Controller('tasks')
@UseGuards(AuthGuard, WorkspaceGuard)
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Post()
  @RequirePermission('tasks:create')
  create(
    @Body() createTaskDto: CreateTaskDto,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.tasksService.create(createTaskDto, req.user.sub, workspace);
  }

  @Get()
  @RequireWorkspace()
  findAll(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('assignedOnly') assignedOnly?: string,
    @Query('sprintId') sprintId?: string,
    @Query('projectId') projectId?: string,
    @Query('boardId') boardId?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('status') status?: string,
    @Query('dueFrom') dueFrom?: string,
    @Query('dueTo') dueTo?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.tasksService.findAll(workspace, req.user.sub, {
      assignedOnly: assignedOnly === 'true',
      sprintId: optionalId(sprintId),
      projectId: optionalId(projectId),
      boardId: optionalId(boardId),
      assigneeId: optionalId(assigneeId),
      status: status ? (normalizeTaskStatus(status) ?? undefined) : undefined,
      dueFrom: optionalDate(dueFrom),
      dueTo: optionalDate(dueTo),
      limit: optionalCount(limit),
      offset: optionalCount(offset),
    });
  }

  @Get(':id')
  async findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    const { task } = await this.tasksService.getTaskAccess(id, req.user.sub);
    return task;
  }

  @Get(':id/full')
  async findFullTask(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.tasksService.getTaskAccess(id, req.user.sub);
    return this.tasksService.findFullTask(id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() updateTaskDto: UpdateTaskDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.update(id, updateTaskDto, req.user.sub);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.remove(id, req.user.sub);
  }

  // --- Checklists ---

  @Post(':id/checklists')
  addChecklist(
    @Param('id', ParseIdPipe) id: number,
    @Body() body: ChecklistDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.addChecklist(id, req.user.sub, body.title);
  }

  @Delete(':id/checklists/:clId')
  removeChecklist(
    @Param('id', ParseIdPipe) id: number,
    @Param('clId', ParseIdPipe) clId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.removeChecklist(id, clId, req.user.sub);
  }

  @Post(':id/checklists/:clId/items')
  addChecklistItem(
    @Param('id', ParseIdPipe) id: number,
    @Param('clId', ParseIdPipe) clId: number,
    @Body() body: ChecklistItemDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.addChecklistItem(
      id,
      clId,
      req.user.sub,
      body.title || body.content || '',
    );
  }

  @Patch(':id/checklists/:clId/items/:itemId')
  toggleChecklistItem(
    @Param('id', ParseIdPipe) id: number,
    @Param('clId', ParseIdPipe) clId: number,
    @Param('itemId', ParseIdPipe) itemId: number,
    @Body() body: ToggleChecklistItemDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.toggleChecklistItem(
      id,
      clId,
      itemId,
      req.user.sub,
      body.isCompleted,
    );
  }

  @Delete(':id/checklists/:clId/items/:itemId')
  removeChecklistItem(
    @Param('id', ParseIdPipe) id: number,
    @Param('clId', ParseIdPipe) clId: number,
    @Param('itemId', ParseIdPipe) itemId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.removeChecklistItem(
      id,
      clId,
      itemId,
      req.user.sub,
    );
  }

  // --- Comments ---

  @Post(':id/comments')
  addComment(
    @Param('id', ParseIdPipe) id: number,
    @Body() body: TaskCommentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.addComment(
      id,
      req.user.sub,
      body.content,
      body.mentionedUserIds,
    );
  }

  @Delete(':id/comments/:commentId')
  removeComment(
    @Param('id', ParseIdPipe) id: number,
    @Param('commentId', ParseIdPipe) commentId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tasksService.removeComment(id, commentId, req.user.sub);
  }
}
