import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { and, eq, gt, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service.js';
import {
  authSessions,
  realtimeUserVersions,
  users,
} from '../database/schema.js';
import { isValidId } from '../common/validation.js';

const sessionLogger = new Logger('SessionValidation');

export const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Check the durable session and live account in one indexed lookup. */
export async function loadActiveUserForToken(
  dbService: DatabaseService,
  payload: {
    sub?: unknown;
    sid?: unknown;
    generation?: unknown;
    exp?: unknown;
  },
) {
  const { sub, sid, generation, exp } = payload;
  if (
    !isValidId(sub) ||
    typeof sid !== 'string' ||
    !SESSION_ID_PATTERN.test(sid) ||
    typeof generation !== 'number' ||
    !Number.isSafeInteger(generation) ||
    generation < 0 ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp)
  ) {
    throw new UnauthorizedException();
  }
  const query = dbService.db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      status: users.status,
      authorization_version:
        sql<string>`coalesce(${realtimeUserVersions.version}, 0)::text`.as(
          'authorization_version',
        ),
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .leftJoin(realtimeUserVersions, eq(realtimeUserVersions.userId, users.id))
    .where(
      and(
        eq(authSessions.id, sid),
        eq(authSessions.userId, sub),
        gt(authSessions.expiresAt, sql`now()`),
      ),
    )
    .limit(1)
    .toSQL();
  const [user] = await dbService
    .queryWithDeadline<{
      id: number;
      email: string;
      name: string;
      role: string | null;
      status: string | null;
      authorization_version: string;
    }>(query)
    .catch(() => {
      sessionLogger.warn('Session lookup unavailable');
      throw new ServiceUnavailableException(
        'Session verification is temporarily unavailable',
      );
    });
  if (!user || (user.status && user.status.toLowerCase() !== 'active')) {
    throw new UnauthorizedException();
  }
  return { ...user, sessionId: sid, sessionGeneration: generation };
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private jwtService: JwtService,
    private dbService: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Partial<AuthenticatedRequest> & Request>();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException();
    }
    if (!process.env.JWT_SECRET) {
      throw new UnauthorizedException('JWT_SECRET not configured');
    }

    let payload: Record<string, unknown>;
    try {
      payload = await this.jwtService.verifyAsync<Record<string, unknown>>(
        token,
        {
          secret: process.env.JWT_SECRET,
        },
      );
    } catch {
      throw new UnauthorizedException();
    }

    // Older channel-invite emails embedded 7-day tokens (with a channelId claim) in the link;
    // they must not work as login sessions.
    if (payload?.channelId !== undefined) {
      throw new UnauthorizedException();
    }

    const user = await loadActiveUserForToken(this.dbService, payload);
    // Expose live account data so role changes apply without waiting for the token to expire.
    request['user'] = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      sessionId: user.sessionId,
      sessionGeneration: user.sessionGeneration,
    };
    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
