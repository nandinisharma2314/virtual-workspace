import type { AuthenticatedRequest } from '../authenticated-request.js';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator.js';

/**
 * Checks the platform-wide role. Must run after AuthGuard, which loads the live role
 * from the database into `request.user.role`.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) {
      throw new ForbiddenException(
        'Insufficient permissions: Authentication required',
      );
    }

    const userRole = String(user.role || '').toLowerCase();
    if (!requiredRoles.some((role) => role.toLowerCase() === userRole)) {
      throw new ForbiddenException(
        `Insufficient permissions: Requires ${requiredRoles.join(' or ')}`,
      );
    }

    return true;
  }
}
