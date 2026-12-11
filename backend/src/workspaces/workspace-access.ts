import type { Request } from 'express';
import { BadRequestException } from '@nestjs/common';
import type { WorkspacePermission } from './workspace-permissions.js';
import { isValidId } from '../common/validation.js';

/** The caller's resolved membership in one workspace (attached to `request.workspace` by WorkspaceGuard). */
export interface WorkspaceAccess {
  id: number;
  isOwner: boolean;
  role: string;
  customRoleLabel: string;
  permissions: string[];
}

function parseWorkspaceId(raw: unknown): number | undefined {
  const value: unknown = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === null || value === '') return undefined;
  const id =
    typeof value === 'string' || typeof value === 'number'
      ? Number(value)
      : NaN;
  if (!isValidId(id)) {
    throw new BadRequestException('Invalid workspace id');
  }
  return id;
}

/**
 * Reads the active workspace from the `x-workspace-id` header, falling back to the
 * `?workspaceId=` query parameter or a `:workspaceId` route parameter.
 */
export function getRequestWorkspaceId(
  req: Pick<Request, 'headers' | 'query' | 'params'>,
): number | undefined {
  return (
    parseWorkspaceId(req?.headers?.['x-workspace-id']) ??
    parseWorkspaceId(req?.query?.workspaceId) ??
    parseWorkspaceId(req?.params?.workspaceId)
  );
}

/** True when the caller owns the workspace or holds every listed permission. */
export function hasPermission(
  access: WorkspaceAccess,
  ...permissions: WorkspacePermission[]
): boolean {
  return (
    access.isOwner || permissions.every((p) => access.permissions.includes(p))
  );
}

/** True when the caller owns the workspace or holds at least one listed permission. */
export function hasAnyPermission(
  access: WorkspaceAccess,
  ...permissions: WorkspacePermission[]
): boolean {
  return (
    access.isOwner || permissions.some((p) => access.permissions.includes(p))
  );
}
