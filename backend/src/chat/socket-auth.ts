import type { Socket } from 'socket.io';
import type { JwtService } from '@nestjs/jwt';
import type { DatabaseService } from '../database/database.service.js';
import { getAllowedOrigins } from '../config/cors.js';
import { loadActiveUserForToken } from '../auth/auth.guard.js';

/** Extracts the bearer token from the socket handshake (auth payload, header or query). */
export function getHandshakeToken(client: Socket): string | undefined {
  const raw: unknown =
    client.handshake.auth?.token ||
    client.handshake.headers?.authorization?.split(' ')[1] ||
    client.handshake.query?.token;
  return typeof raw === 'string' && raw ? raw : undefined;
}

export interface AuthenticatedSocketData {
  userId?: number;
  userName?: string;
  sessionId?: string;
  authorizationVersion?: string;
  expiresAt?: number;
}

/** Close an admitted connection at expiry, including idle sockets receiving broadcasts. */
function disconnectAtExpiry(socket: Socket, expiresAt: number) {
  const maximumDelay = 2_147_483_647;
  const expire = () => {
    const remaining = expiresAt - Date.now();
    if (remaining > 0) {
      timer = setTimeout(expire, Math.min(maximumDelay, remaining));
      return;
    }
    socket.disconnect(true);
  };
  let timer = setTimeout(
    expire,
    Math.min(maximumDelay, expiresAt - Date.now()),
  );
  const clear = () => {
    clearTimeout(timer);
    socket.conn.off('close', clear);
    socket.off('disconnect', clear);
  };
  socket.once('disconnect', clear);
  socket.conn.once('close', clear);
}

/**
 * Socket.IO middleware: authenticates the handshake before the connection is accepted, so no
 * event can be handled for an unknown user. Safe to register more than once.
 */
export function createSocketAuthMiddleware(
  jwtService: JwtService,
  dbService: DatabaseService,
) {
  return async (socket: Socket, next: (err?: Error) => void) => {
    const data = socket.data as AuthenticatedSocketData;
    if (data.userId) return next();
    try {
      const origin = socket.handshake.headers.origin;
      if (origin && !getAllowedOrigins().includes(origin)) {
        throw new Error('Unauthorized origin');
      }
      const token = getHandshakeToken(socket);
      if (!token || !process.env.JWT_SECRET) throw new Error('Unauthorized');
      const payload = await jwtService.verifyAsync<Record<string, unknown>>(
        token,
        {
          secret: process.env.JWT_SECRET,
        },
      );
      // Old channel-invite links carried tokens with a channelId claim; they are not sessions.
      if (payload?.channelId !== undefined) throw new Error('Unauthorized');
      if (typeof payload?.exp !== 'number' || !Number.isFinite(payload.exp)) {
        throw new Error('Unauthorized');
      }
      const user = await loadActiveUserForToken(dbService, payload);
      const expiresAt = payload.exp * 1000;
      if (expiresAt <= Date.now() || socket.conn.readyState !== 'open') {
        throw new Error('Unauthorized');
      }
      disconnectAtExpiry(socket, expiresAt);
      data.userId = user.id;
      data.userName = user.name;
      data.sessionId = user.sessionId;
      data.authorizationVersion = user.authorization_version;
      data.expiresAt = expiresAt;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  };
}
