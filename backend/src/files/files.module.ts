import { Module } from '@nestjs/common';
import { FilesService } from './files.service.js';
import { FilesController, FilesDevController } from './files.controller.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ChatModule } from '../chat/chat.module.js';

@Module({
  imports: [NotificationsModule, WorkspacesModule, ChatModule],
  // The signed local-storage routes come first so /files/dev-download isn't taken by /files/:id.
  controllers: [FilesDevController, FilesController],
  providers: [FilesService],
})
export class FilesModule {}
