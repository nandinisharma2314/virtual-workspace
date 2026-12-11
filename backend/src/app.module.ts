import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DatabaseModule } from './database/database.module.js';
import { UsersModule } from './users/users.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ProjectsModule } from './projects/projects.module';
import { TasksModule } from './tasks/tasks.module';
import { TeamsModule } from './teams/teams.module';
import { SprintsModule } from './sprints/sprints.module';
import { ChatModule } from './chat/chat.module';
import { MeetingsModule } from './meetings/meetings.module';
import { FilesModule } from './files/files.module';
import { DocumentsModule } from './documents/documents.module';
import { ReportsModule } from './reports/reports.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { NotificationsModule } from './notifications/notifications.module.js';
import { MailModule } from './mail/mail.module.js';
import { AdminModule } from './admin/admin.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';
import { BoardsModule } from './boards/boards.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SystemConfigModule } from './system-config/system-config.module.js';
import { RealtimeModule } from './common/realtime.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    // Applied per route with ThrottlerGuard (auth endpoints, invitation emails).
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 60 }],
      errorMessage: 'Too many attempts. Please wait a minute and try again.',
    }),
    RealtimeModule,
    DatabaseModule,
    StorageModule,
    SystemConfigModule,
    UsersModule,
    AuthModule,
    ProjectsModule,
    TasksModule,
    TeamsModule,
    SprintsModule,
    ChatModule,
    MeetingsModule,
    FilesModule,
    DocumentsModule,
    ReportsModule,
    DashboardModule,
    NotificationsModule,
    MailModule,
    AdminModule,
    WorkspacesModule,
    BoardsModule,
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
