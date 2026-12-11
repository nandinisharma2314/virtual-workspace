import { Module } from '@nestjs/common';
import { AvatarsController, UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';

@Module({
  imports: [WorkspacesModule],
  controllers: [UsersController, AvatarsController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
