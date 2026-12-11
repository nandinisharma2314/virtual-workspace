import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
  HttpCode,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { BoardsService } from './boards.service.js';
import {
  CreateBoardDto,
  UpdateBoardDto,
  CreateBoardListDto,
  UpdateBoardListDto,
  MoveCardDto,
} from './dto/boards.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

/** Routes with a board id act on that board's workspace after checking the caller's access. */
@Controller('boards')
@UseGuards(AuthGuard, WorkspaceGuard)
export class BoardsController {
  constructor(private readonly boardsService: BoardsService) {}

  @Post()
  @RequirePermission('boards:create')
  create(
    @Body() dto: CreateBoardDto,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.boardsService.createBoard(req.user.sub, workspace, dto);
  }

  @Get()
  @RequireWorkspace()
  findAll(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.boardsService.findAllBoards(workspace, req.user.sub);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.getBoard(id, req.user.sub);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateBoardDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.updateBoard(id, req.user.sub, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.deleteBoard(id, req.user.sub);
  }

  // --- Board Lists (Columns) ---

  @Post(':id/lists')
  createList(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: CreateBoardListDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.createList(id, req.user.sub, dto);
  }

  @Patch(':id/lists/:listId')
  updateList(
    @Param('id', ParseIdPipe) id: number,
    @Param('listId', ParseIdPipe) listId: number,
    @Body() dto: UpdateBoardListDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.updateList(id, listId, req.user.sub, dto);
  }

  @Delete(':id/lists/:listId')
  removeList(
    @Param('id', ParseIdPipe) id: number,
    @Param('listId', ParseIdPipe) listId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.deleteList(id, listId, req.user.sub);
  }

  // --- Moving Cards between Lists ---

  @HttpCode(200)
  @Patch(':id/cards/move')
  moveCard(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: MoveCardDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.boardsService.moveCard(id, dto, req.user.sub);
  }
}
