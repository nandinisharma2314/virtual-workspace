import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { WorkspacesService } from './workspaces.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { UserThrottlerGuard } from '../common/user-throttler.guard.js';
import {
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
} from './dto/create-workspace.dto.js';
import { CreateRoleDto, UpdateRoleDto } from './dto/create-role.dto.js';
import {
  AcceptInviteDto,
  InviteMemberDto,
  TransferOwnershipDto,
  UpdateMemberDto,
} from './dto/member-management.dto.js';

/** Invitation details for the signed-out invite page; the token in the link is the secret. */
@Controller('workspaces/invites')
export class PublicInvitesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':token/summary')
  getInviteSummary(@Param('token') token: string) {
    return this.workspacesService.getInviteSummary(token);
  }
}

/** Workspace identity for a URL slug, shown on pre-sign-in pages. No membership data. */
@Controller('workspaces/public')
export class PublicWorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':slug')
  getWorkspaceBySlug(@Param('slug') slug: string) {
    return this.workspacesService.getWorkspaceBySlug(slug);
  }
}

@Controller('workspaces')
@UseGuards(AuthGuard)
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Get('permissions')
  getPermissions() {
    return this.workspacesService.getAvailablePermissions();
  }

  @Post()
  createWorkspace(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateWorkspaceDto,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.createWorkspace(userId, dto);
  }

  @Get()
  getUserWorkspaces(@Req() req: AuthenticatedRequest) {
    const userId = req.user.sub;
    return this.workspacesService.getUserWorkspaces(userId);
  }

  @Post('invites/accept')
  acceptInvite(@Req() req: AuthenticatedRequest, @Body() dto: AcceptInviteDto) {
    const userId = req.user.sub;
    return this.workspacesService.acceptInvite(dto.token, userId);
  }

  @Post('invites/decline')
  declineInvite(
    @Req() req: AuthenticatedRequest,
    @Body() dto: AcceptInviteDto,
  ) {
    return this.workspacesService.declineInvite(dto.token, req.user.sub);
  }

  @Get('invites/:token/preview')
  getInvitePreview(
    @Req() req: AuthenticatedRequest,
    @Param('token') token: string,
  ) {
    return this.workspacesService.getInvitePreview(token, req.user.sub);
  }

  /** Pending invitations for the caller's (verified) email address. */
  @Get('invites/mine')
  getMyInvites(@Req() req: AuthenticatedRequest) {
    return this.workspacesService.getMyInvites(req.user.sub);
  }

  @Get(':id')
  getWorkspace(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.getWorkspaceById(id, userId);
  }

  @Patch(':id')
  updateWorkspace(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.updateWorkspace(id, userId, dto);
  }

  @Delete(':id')
  deleteWorkspace(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.deleteWorkspace(id, userId);
  }

  @Post(':id/leave')
  leaveWorkspace(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.workspacesService.leaveWorkspace(id, req.user.sub);
  }

  @Post(':id/transfer-ownership')
  transferOwnership(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.workspacesService.transferOwnership(
      id,
      req.user.sub,
      dto.userId,
    );
  }

  // --- Roles Management ---

  @Get(':id/roles')
  getRoles(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.workspacesService.getRoles(id, req.user.sub);
  }

  @Post(':id/roles')
  createRole(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: CreateRoleDto,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.createRole(id, userId, dto);
  }

  @Patch(':id/roles/:roleId')
  updateRole(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('roleId', ParseIdPipe) roleId: number,
    @Body() dto: UpdateRoleDto,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.updateRole(id, roleId, userId, dto);
  }

  @Delete(':id/roles/:roleId')
  deleteRole(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('roleId', ParseIdPipe) roleId: number,
  ) {
    const userId = req.user.sub;
    return this.workspacesService.deleteRole(id, roleId, userId);
  }

  // --- Members Management ---

  @Get(':id/members')
  getMembers(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.workspacesService.getMembers(id, req.user.sub);
  }

  @Patch(':id/members/:userId')
  updateMember(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('userId', ParseIdPipe) targetUserId: number,
    @Body() dto: UpdateMemberDto,
  ) {
    const currentUserId = req.user.sub;
    return this.workspacesService.updateMember(
      id,
      targetUserId,
      currentUserId,
      dto,
    );
  }

  @Delete(':id/members/:userId')
  removeMember(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('userId', ParseIdPipe) targetUserId: number,
  ) {
    const currentUserId = req.user.sub;
    return this.workspacesService.removeMember(id, targetUserId, currentUserId);
  }

  // --- Invitations ---

  @Get(':id/invites')
  getInvites(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.workspacesService.getInvites(id, req.user.sub);
  }

  // Each invitation sends an email to an outside address.
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @Post(':id/invites')
  inviteMember(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: InviteMemberDto,
  ) {
    const currentUserId = req.user.sub;
    return this.workspacesService.inviteMember(id, currentUserId, dto);
  }

  @Delete(':id/invites/:inviteId')
  revokeInvite(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('inviteId', ParseIdPipe) inviteId: number,
  ) {
    return this.workspacesService.revokeInvite(id, inviteId, req.user.sub);
  }
}
