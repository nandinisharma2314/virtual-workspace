import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ChatModule } from '../chat/chat.module.js';

@Module({
  imports: [AuthModule, WorkspacesModule, ChatModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
