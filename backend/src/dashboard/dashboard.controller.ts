import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { Controller, Get, Param, Req, UseGuards, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service.js';
import { Throttle } from '@nestjs/throttler';
import { UserThrottlerGuard } from '../common/user-throttler.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

@Controller('dashboard')
@UseGuards(AuthGuard, WorkspaceGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  /** `tzOffset`: viewer's minutes ahead of UTC (-new Date().getTimezoneOffset()). */
  @Get()
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @RequireWorkspace()
  getDashboardData(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('tzOffset') tzOffset?: string,
    @Query('roadmap') roadmap?: string,
    @Query('calendar') calendar?: string,
    @Query('scope') scope?: string,
  ) {
    return this.dashboardService.getDashboardData(
      req.user.sub,
      workspace,
      Number(tzOffset) || 0,
      roadmap === 'paged',
      calendar === 'day',
      scope,
    );
  }

  @Get('roadmap')
  @RequireWorkspace()
  getRoadmap(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('q') query?: string,
    @Query('column') column?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('scope') scope?: string,
  ) {
    return this.dashboardService.getRoadmap(
      req.user.sub,
      workspace.id,
      query,
      column,
      cursor,
      limit === undefined ? undefined : Number(limit),
      this.dashboardService.isWorkspaceScope(workspace, scope),
    );
  }

  @Get('sections/:section')
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @RequireWorkspace()
  getSection(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Param('section') section: string,
    @Query('tzOffset') offset?: string,
    @Query('scope') scope?: string,
  ) {
    return this.dashboardService.getSection(
      req.user.sub,
      workspace,
      section,
      Number(offset) || 0,
      scope,
    );
  }

  @Get('tasks')
  @RequireWorkspace()
  getMatchingTasks(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('filter') filter: string,
    @Query('tzOffset') offset?: string,
    @Query('scope') scope?: string,
    @Query('before') before?: string,
  ) {
    return this.dashboardService.getMatchingTasks(
      req.user.sub,
      workspace,
      filter,
      Number(offset) || 0,
      scope,
      before,
    );
  }
  @Get('calendar')
  @RequireWorkspace()
  getCalendarEvents(
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('day') day?: string,
    @Query('tzOffset') tzOffset?: string,
    @Query('endOffset') endOffset?: string,
    @Query('cursor') cursor?: string,
    @Query('scope') scope?: string,
  ) {
    return this.dashboardService.getCalendarEvents(
      req.user.sub,
      workspace,
      day,
      Number(tzOffset ?? 0),
      Number(endOffset ?? tzOffset ?? 0),
      cursor,
      scope,
    );
  }
}
