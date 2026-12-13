import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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
  DecideJoinRequestDto,
  InviteMemberDto,
  RequestJoinDto,
  TransferOwnershipDto,
  UpdateMemberDto,
  UpdateUsernameDto,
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
  @Get(':slug/check')
  checkSlug(@Param('slug') slug: string) {
    return this.workspacesService
      .isSlugAvailable(slug)
      .then((available) => ({ slug: slug.trim().toLowerCase(), available }));
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':slug')
  getWorkspaceBySlug(@Param('slug') slug: string) {
    return this.workspacesService.getWorkspaceBySlug(slug);
  }

  /** Public logo image for a workspace (shown on pre-sign-in pages). */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':slug/logo')
  async getWorkspaceLogo(@Param('slug') slug: string, @Res() res: Response) {
    const { redirectUrl } =
      await this.workspacesService.getWorkspaceLogoTarget(slug);
    res.redirect(302, redirectUrl);
  }

  /** Signed-out join request for the workspace at this slug (Slack's domain join). */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':slug/join-requests')
  requestJoin(@Param('slug') slug: string, @Body() dto: RequestJoinDto) {
    return this.workspacesService.requestJoinWorkspace(
      slug,
      dto.email,
      dto.name,
      dto.message,
    );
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

  /** Join requests: incoming (for workspaces the caller can invite to) + own outgoing. */
  @Get('join-requests/mine')
  getMyJoinRequests(@Req() req: AuthenticatedRequest) {
    return this.workspacesService.getMyJoinRequests(req.user.sub);
  }

  @Get(':id/join-requests')
  getWorkspaceJoinRequests(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.workspacesService.getWorkspaceJoinRequests(id, req.user.sub);
  }

  @Get(':id/join-requests/mine')
  getJoinRequestStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    return this.workspacesService.getJoinRequestStatus(id, req.user.sub);
  }

  @Post(':id/join-requests/:requestId/accept')
  acceptJoinRequest(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('requestId', ParseIdPipe) requestId: number,
    @Body() dto: DecideJoinRequestDto,
  ) {
    return this.workspacesService.decideJoinRequest(
      id,
      requestId,
      req.user.sub,
      true,
      dto?.roleId,
    );
  }

  @Post(':id/join-requests/:requestId/decline')
  declineJoinRequest(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Param('requestId', ParseIdPipe) requestId: number,
  ) {
    return this.workspacesService.decideJoinRequest(
      id,
      requestId,
      req.user.sub,
      false,
    );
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

  /** The caller's own @handle in this workspace. */
  @Put(':id/members/me/username')
  updateMyUsername(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateUsernameDto,
  ) {
    return this.workspacesService.updateMyUsername(
      id,
      req.user.sub,
      dto.username,
    );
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
