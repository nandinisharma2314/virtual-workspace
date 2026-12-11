import type { AuthenticatedRequest } from '../../auth/authenticated-request.js';
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WorkspacesService } from '../workspaces.service.js';
import { PERMISSIONS_KEY } from '../decorators/require-permission.decorator.js';
import { REQUIRE_WORKSPACE_KEY } from '../decorators/require-workspace.decorator.js';
import { WorkspacePermission } from '../workspace-permissions.js';
import { getRequestWorkspaceId } from '../workspace-access.js';

/**
 * Resolves the active workspace (x-workspace-id header, ?workspaceId= or :workspaceId) and
 * verifies the caller is an active member. The result is attached to `request.workspace`.
 *
 * Routes decorated with @RequirePermission or @RequireWorkspace must send a workspace;
 * other routes pass through with `request.workspace` undefined when none is sent.
 */
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly workspacesService: WorkspacesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user || !user.sub) {
      throw new UnauthorizedException('Authentication required');
    }

    const targets = [context.getHandler(), context.getClass()];
    const requiredPermissions =
      this.reflector.getAllAndOverride<WorkspacePermission[]>(
        PERMISSIONS_KEY,
        targets,
      ) ?? [];
    const workspaceRequired =
      requiredPermissions.length > 0 ||
      this.reflector.getAllAndOverride<boolean>(
        REQUIRE_WORKSPACE_KEY,
        targets,
      ) === true;

    const workspaceId = getRequestWorkspaceId(request);
    if (!workspaceId) {
      if (workspaceRequired) {
        throw new BadRequestException(
          'Workspace context (x-workspace-id header) is required',
        );
      }
      return true;
    }

    request.workspace = await this.workspacesService.requireAccess(
      user.sub,
      workspaceId,
      ...requiredPermissions,
    );
    return true;
  }
}
