import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ReportsService } from './reports.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequirePermission } from '../workspaces/decorators/require-permission.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('reports')
@UseGuards(AuthGuard, WorkspaceGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('dashboard')
  @RequirePermission('reports:view')
  /** `tzOffset`: viewer's minutes ahead of UTC (-new Date().getTimezoneOffset()). */
  getDashboardData(
    @Query('range') range: string,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('tzOffset') tzOffset?: string,
  ) {
    return this.reportsService.getDashboardData(
      range,
      workspace.id,
      Number(tzOffset) || 0,
    );
  }
}
