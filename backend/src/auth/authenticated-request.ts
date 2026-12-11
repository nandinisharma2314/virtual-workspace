import type { Request } from 'express';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

export interface AuthenticatedUser {
  sub: number;
  sessionId: string;
  sessionGeneration: number;
  email: string;
  name: string;
  role: string | null;
}

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
  workspace?: WorkspaceAccess;
}
