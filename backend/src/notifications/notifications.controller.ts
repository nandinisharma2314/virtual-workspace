import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Patch,
  Delete,
  Param,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { NotificationsService } from './notifications.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { getRequestWorkspaceId } from '../workspaces/workspace-access.js';

/** Notifications are personal: every route only touches rows owned by the caller. */
@Controller('user-notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  async getNotifications(@Request() req: AuthenticatedRequest) {
    return this.notificationsService.getUserNotifications(
      req.user.sub,
      getRequestWorkspaceId(req),
    );
  }

  @Patch('mark-all-read')
  async markAllAsRead(@Request() req: AuthenticatedRequest) {
    return this.notificationsService.markAllAsRead(
      req.user.sub,
      getRequestWorkspaceId(req),
    );
  }

  @Patch(':id/read')
  async markAsRead(
    @Param('id', ParseIdPipe) id: number,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.notificationsService.markAsRead(id, req.user.sub);
  }

  @Patch(':id/unread')
  async markAsUnread(
    @Param('id', ParseIdPipe) id: number,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.notificationsService.markAsUnread(id, req.user.sub);
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseIdPipe) id: number,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.notificationsService.remove(id, req.user.sub);
  }
}
