import { SetMetadata } from '@nestjs/common';

export const REQUIRE_WORKSPACE_KEY = 'require_workspace';

/** Makes WorkspaceGuard reject the request when no workspace context (x-workspace-id) is sent. */
export const RequireWorkspace = () => SetMetadata(REQUIRE_WORKSPACE_KEY, true);
