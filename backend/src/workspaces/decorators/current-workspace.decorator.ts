import type { AuthenticatedRequest } from '../../auth/authenticated-request.js';
import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const CurrentWorkspace = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const request = ctx
      .switchToHttp()
      .getRequest<Pick<AuthenticatedRequest, 'workspace'>>();
    return request.workspace;
  },
);
