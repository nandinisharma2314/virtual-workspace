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
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { NEXT_CURSOR_HEADER, parseListPage } from '../common/list-page.js';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { DocumentsService } from './documents.service.js';
import {
  CreateDocumentDto,
  UpdateDocumentDto,
} from './dto/create-document.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('documents')
@UseGuards(AuthGuard, WorkspaceGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post()
  @RequirePermission('documents:manage')
  create(
    @Body() dto: CreateDocumentDto,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.documentsService.create(dto, req.user.sub, workspace);
  }

  @Get()
  @RequireWorkspace()
  async findAll(
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const page = await this.documentsService.findAll(
      workspace.id,
      parseListPage(query),
    );
    if (page.nextCursor)
      response.setHeader(NEXT_CURSOR_HEADER, page.nextCursor);
    return page.items;
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documentsService.findOne(id, req.user.sub);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateDocumentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documentsService.update(id, req.user.sub, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documentsService.remove(id, req.user.sub);
  }
}
