import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
  Query,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { Throttle } from '@nestjs/throttler';
import { ChatService } from './chat.service.js';
import { UserThrottlerGuard } from '../common/user-throttler.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { getRequestWorkspaceId } from '../workspaces/workspace-access.js';
import { isValidId } from '../common/validation.js';
import {
  AddChannelMemberDto,
  CreateChannelDto,
  CreatePersonalGroupDto,
  EditMessageDto,
  ReactionDto,
  UpdateChannelDto,
} from './dto/chat.dto.js';

function optionalInt(value?: string) {
  const parsed = Number(value);
  return value && isValidId(parsed) ? parsed : undefined;
}

@UseGuards(AuthGuard)
@Controller('chat')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('ice-servers')
  getIceServers() {
    return this.chatService.getIceServers();
  }

  @Get('messages/:channelId')
  getMessages(
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.chatService.getMessagesByChannel(channelId, req.user.sub, {
      before: optionalInt(before),
      limit: optionalInt(limit),
    });
  }

  @Get('info/:channelId')
  getInfo(
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.getChannelInfo(
      channelId,
      req.user.sub,
      getRequestWorkspaceId(req),
    );
  }

  @Patch('info/:channelId')
  updateInfo(
    @Param('channelId') channelId: string,
    @Body() body: UpdateChannelDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.updateChannelInfo(channelId, req.user.sub, body);
  }

  // Adding someone outside the workspace emails them an invitation.
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @Post('members/:channelId')
  addMember(
    @Param('channelId') channelId: string,
    @Body() body: AddChannelMemberDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.addMemberByEmail(
      channelId,
      body.email,
      req.user.sub,
      body.workspaceMembersOnly,
    );
  }

  @Get('direct-message-users')
  getDirectMessageUsers(@Req() req: AuthenticatedRequest) {
    return this.chatService.getDirectMessageUsers(
      req.user.sub,
      getRequestWorkspaceId(req),
    );
  }

  @Get('channels')
  getChannels(@Req() req: AuthenticatedRequest) {
    return this.chatService.getChannelsForUser(
      req.user.sub,
      getRequestWorkspaceId(req),
    );
  }

  /** Marks a channel or DM as read up to now (clears its unread count). */
  @Post('channels/:channelId/read')
  markRead(
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.markRead(channelId, req.user.sub);
  }

  @Post('direct-group')
  createPersonalGroup(
    @Body() body: CreatePersonalGroupDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.createPersonalGroup(
      req.user.sub,
      getRequestWorkspaceId(req),
      body,
    );
  }

  @Post('channels')
  createChannel(
    @Body() body: CreateChannelDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.createChannel(
      req.user.sub,
      getRequestWorkspaceId(req),
      body,
    );
  }

  @Patch('messages/:id')
  editMessage(
    @Param('id', ParseIdPipe) id: number,
    @Body() body: EditMessageDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.editMessage(id, req.user.sub, body.content);
  }

  @Delete('messages/:id')
  deleteMessage(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.deleteMessage(id, req.user.sub);
  }

  @Get('invitations')
  getInvitations(@Req() req: AuthenticatedRequest) {
    return this.chatService.getPendingInvitations(req.user.sub);
  }

  @Post('invitations/:channelId/accept')
  acceptInvitation(
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.acceptInvitation(channelId, req.user.sub);
  }

  @Post('invitations/:channelId/decline')
  declineInvitation(
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.declineInvitation(channelId, req.user.sub);
  }

  @Post('channels/:channelId/leave')
  leaveChannel(
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.leaveChannel(channelId, req.user.sub);
  }

  @Delete('channels/:channelId/members/:userId')
  removeMember(
    @Param('channelId') channelId: string,
    @Param('userId', ParseIdPipe) targetUserId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.removeMember(channelId, targetUserId, req.user.sub);
  }

  @Delete('channels/:channelId/invitations/:userId')
  revokeInvitation(
    @Param('channelId') channelId: string,
    @Param('userId', ParseIdPipe) targetUserId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.chatService.revokeInvitation(
      channelId,
      targetUserId,
      req.user.sub,
    );
  }

  @Post('messages/:id/reactions')
  async addReaction(
    @Param('id', ParseIdPipe) id: number,
    @Body() body: ReactionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { reactions } = await this.chatService.addReaction(
      id,
      req.user.sub,
      body.emoji,
    );
    return reactions;
  }
}
