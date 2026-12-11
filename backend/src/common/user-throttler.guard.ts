import { isValidId } from './validation.js';
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limits per signed-in user instead of per IP address (use after AuthGuard). Several
 * people behind one office address don't share a limit, and one user can't dodge it by
 * switching networks.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user;
    const userId =
      typeof user === 'object' && user !== null && 'sub' in user
        ? user.sub
        : undefined;
    return Promise.resolve(
      isValidId(userId) ? `user:${userId}` : String(req.ip),
    );
  }
}
