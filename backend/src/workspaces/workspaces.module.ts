import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { MailModule } from '../mail/mail.module.js';
import {
  PublicInvitesController,
  PublicWorkspacesController,
  WorkspacesController,
} from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';
import { WorkspaceGuard } from './guards/workspace.guard.js';

@Module({
  imports: [DatabaseModule, MailModule],
  controllers: [
    WorkspacesController,
    PublicInvitesController,
    PublicWorkspacesController,
  ],
  providers: [WorkspacesService, WorkspaceGuard],
  exports: [WorkspacesService, WorkspaceGuard],
})
export class WorkspacesModule {}
