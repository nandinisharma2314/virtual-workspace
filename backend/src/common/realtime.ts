import {
  Global,
  Injectable,
  type INestApplicationContext,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Client } from 'pg';
import { PG_SESSION_OPTIONS } from '../database/pg-options.js';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions, Socket } from 'socket.io';
import type { MessageMappingProperties } from '@nestjs/websockets';
import { filter, from, map, mergeMap, type Observable } from 'rxjs';
import { DatabaseService } from '../database/database.service.js';

import {
  RESOURCE_RECIPIENTS_SQL,
  type ResourceChange,
} from './realtime-resource-access.js';

type ResourceRecipient = {
  job: number;
  session_id: string;
  version: string;
  visible: boolean;
};
type Delivery = {
  sockets: Socket[];
  complete: (
    allowed: Set<Socket>,
    recipients?: Map<string, ResourceRecipient>,
  ) => void;
  change?: ResourceChange;
};
type SocketIdentity = {
  sessionId: string;
  authorizationVersion: string;
  expiresAt: number;
};
const MAX_PENDING_DELIVERIES = 256;
const SESSION_VERSIONS_SQL = `select session.id, coalesce(realtime_user_versions.version, 0)::text as version
  from auth_sessions session
  left join realtime_user_versions on realtime_user_versions.user_id = session.user_id
  where session.id = any($1::uuid[]) and session.expires_at > clock_timestamp()`;

function socketIdentity(socket: Socket): SocketIdentity | undefined {
  const data: unknown = socket.data;
  if (
    data &&
    typeof data === 'object' &&
    'sessionId' in data &&
    typeof data.sessionId === 'string' &&
    'authorizationVersion' in data &&
    typeof data.authorizationVersion === 'string' &&
    'expiresAt' in data &&
    typeof data.expiresAt === 'number'
  ) {
    return {
      sessionId: data.sessionId,
      authorizationVersion: data.authorizationVersion,
      expiresAt: data.expiresAt,
    };
  }
}

/** Largest socket message accepted. Files never travel over the socket; they are uploaded. */
export const SOCKET_MAX_PAYLOAD_BYTES = 1_000_000;
const RESOURCE_CHANNEL = 'workspace_realtime_resource_change';
export const REVOCATION_LISTENER_NAME = 'workspace-realtime-revocation';

/** Room every socket of a user joins (see NotificationsGateway). */
export function userRoom(userId: number) {
  return `user_${userId}`;
}

export function sessionRoom(sessionId: string) {
  return `session:${sessionId}`;
}

/** Room every socket of a workspace member joins (see ChatGateway). */
export function workspaceRoom(workspaceId: number) {
  return `presence:ws:${workspaceId}`;
}

/**
 * Single Socket.IO server configuration for every gateway. Without it, the server is created
 * with the options of whichever gateway initialises first.
 */
export class AppIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly realtime: RealtimeService,
  ) {
    super(app);
  }

  override bindMessageHandlers(
    socket: Socket,
    handlers: MessageMappingProperties[],
    transform: (data: unknown) => Observable<unknown>,
  ) {
    // Nest sends handler results as acknowledgements after this transform.
    super.bindMessageHandlers(socket, handlers, (data: unknown) =>
      transform(data).pipe(
        mergeMap((response) =>
          from(this.realtime.authorize(socket)).pipe(
            filter(Boolean),
            map(() => response),
          ),
        ),
      ),
    );
  }

  createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      maxHttpBufferSize: SOCKET_MAX_PAYLOAD_BYTES,
    }) as Server;
  }
}

/**
 * Lets services act on open socket connections: signing users out of live chat when their
 * access ends, and pushing events to users or whole workspaces.
 */
@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly databaseUrl = process.env.DATABASE_URL;
  private server: Server | null = null;
  private listener: Client | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private stopping = false;
  private reconciliation: ReturnType<typeof setTimeout> | undefined;
  private reconciliationDeadline: ReturnType<typeof setTimeout> | undefined;
  private listening = false;
  private generation = 0;
  private readonly pendingDeliveries: Delivery[] = [];
  private deliveryScheduled = false;

  constructor(private readonly database: DatabaseService) {}

  async onModuleInit() {
    await this.listenForRevocations();
  }

  async onModuleDestroy() {
    this.stopping = true;
    this.finishDeliveries(this.pendingDeliveries.splice(0), new Set());
    clearTimeout(this.retry);
    clearTimeout(this.reconciliation);
    clearTimeout(this.reconciliationDeadline);
    await this.listener?.end();
  }

  /** Refuse admission while the notification stream is unavailable or changed during auth. */
  admissionGeneration() {
    return this.listening && !this.stopping ? this.generation : null;
  }

  private async reconcileSessions(client: Client, connectionLost: () => void) {
    if (this.stopping || this.listener !== client) return;
    const sessions = new Map<
      string,
      { socket: Socket; identity: SocketIdentity }[]
    >();
    for (const socket of this.server?.sockets.sockets.values() ?? []) {
      const identity = socketIdentity(socket);
      if (!identity) continue;
      const group = sessions.get(identity.sessionId) ?? [];
      group.push({ socket, identity });
      sessions.set(identity.sessionId, group);
    }
    const deadline = setTimeout(connectionLost, 5_000);
    this.reconciliationDeadline = deadline;
    try {
      // One batch per 250 distinct sessions, regardless of the number of tabs.
      const ids = [...sessions.keys()];
      for (let index = 0; index < ids.length; index += 250) {
        const batch = ids.slice(index, index + 250);
        const { rows } = await client.query<{ id: string; version: string }>(
          SESSION_VERSIONS_SQL,
          [batch],
        );
        if (this.listener !== client || this.stopping) return;
        const versions = new Map(
          rows.map(({ id, version }): [string, string] => [id, version]),
        );
        for (const id of batch) {
          for (const { socket, identity } of sessions.get(id) ?? []) {
            if (
              socket.connected &&
              (versions.get(id) !== identity.authorizationVersion ||
                identity.expiresAt <= Date.now())
            ) {
              socket.disconnect(true);
            }
          }
        }
      }
    } catch {
      connectionLost();
      return;
    } finally {
      clearTimeout(deadline);
    }
    this.reconciliation = setTimeout(
      () => void this.reconcileSessions(client, connectionLost),
      5_000,
    );
  }

  private async listenForRevocations() {
    const client = new Client({
      connectionString: this.databaseUrl,
      options: PG_SESSION_OPTIONS,
      application_name: REVOCATION_LISTENER_NAME,
      connectionTimeoutMillis: 5_000,
      query_timeout: 5_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 5_000,
    });
    this.listener = client;
    const connectionLost = () => {
      if (this.listener !== client || this.stopping) return;
      this.listener = null;
      clearTimeout(this.reconciliation);
      clearTimeout(this.reconciliationDeadline);
      this.listening = false;
      this.generation++;
      this.server?.disconnectSockets(true);
      this.logger.warn('Realtime revocation listener disconnected');
      void client.end().catch(() => {
        this.logger.warn('Could not close failed realtime listener');
      });
      this.retry = setTimeout(() => void this.listenForRevocations(), 1_000);
    };
    client.on('error', connectionLost);
    client.on('end', connectionLost);
    client.on('notification', ({ channel, payload }) => {
      if (this.listener !== client || !payload) return;
      if (channel === RESOURCE_CHANNEL) {
        try {
          // Notices are produced by this service through the authenticated database pool.
          const change = JSON.parse(payload) as ResourceChange;
          if (
            (change.kind === 'task' ||
              change.kind === 'board' ||
              change.kind === 'meeting') &&
            Number.isSafeInteger(change.workspaceId) &&
            Number.isSafeInteger(change.id) &&
            ['created', 'updated', 'deleted'].includes(change.action)
          ) {
            this.queueResourceChange(change);
          }
        } catch {
          this.logger.warn('Invalid realtime resource notification');
        }
        return;
      }
      if (/^session:[0-9a-f-]{36}$/.test(payload)) {
        this.generation++;
        this.server?.in(payload).disconnectSockets(true);
      } else if (/^\d+$/.test(payload)) {
        this.generation++;
        this.disconnectUser(Number(payload));
      }
    });
    try {
      await client.connect();
      await client.query('LISTEN workspace_realtime_revocation');
      await client.query('LISTEN workspace_realtime_resource_change');
      if (this.listener === client && !this.stopping) {
        this.listening = true;
        this.reconciliation = setTimeout(
          () => void this.reconcileSessions(client, connectionLost),
          5_000,
        );
      }
    } catch {
      connectionLost();
    }
  }

  attach(server: Server) {
    this.server = server;
  }

  /** Closes every open connection of a user. Reconnecting requires a session that is still valid. */
  disconnectUser(userId: number) {
    this.server?.in(userRoom(userId)).disconnectSockets(true);
  }

  /** Takes a user's open connections out of rooms (e.g. channels they lost access to). */
  removeFromRoom(userId: number, room: string | string[]) {
    this.server?.in(userRoom(userId)).socketsLeave(room);
  }

  private scheduleDelivery() {
    if (this.deliveryScheduled || this.pendingDeliveries.length === 0) return;
    this.deliveryScheduled = true;
    setImmediate(() => void this.flushDeliveries());
  }

  private finishDeliveries(
    batch: Delivery[],
    allowed: Set<Socket>,
    recipients?: Map<number, Map<string, ResourceRecipient>>,
  ) {
    for (const [index, delivery] of batch.entries()) {
      try {
        delivery.complete(allowed, recipients?.get(index));
      } catch {
        this.logger.warn('A realtime packet could not be delivered');
      }
    }
  }

  private async flushDeliveries() {
    const batch = this.pendingDeliveries.splice(0);
    const allowed = new Set<Socket>();
    const audiences = new Map<number, Map<string, ResourceRecipient>>();
    try {
      if (this.admissionGeneration() === null) return;
      const candidates = new Map<Socket, SocketIdentity>();
      for (const { sockets } of batch) {
        for (const socket of sockets) {
          const identity = socketIdentity(socket);
          if (socket.connected && identity) candidates.set(socket, identity);
        }
      }
      if (candidates.size === 0) return;
      const sessionsFor = (sockets: Socket[]) => [
        ...new Set(
          sockets.flatMap((socket) => candidates.get(socket)?.sessionId ?? []),
        ),
      ];
      const ids = sessionsFor(
        batch.flatMap((delivery) => (delivery.change ? [] : delivery.sockets)),
      );
      const requests = batch.flatMap(({ change, sockets }, job) =>
        change ? [{ job, change, sessions: sessionsFor(sockets) }] : [],
      );
      const sessionRead = ids.length
        ? this.database.queryWithDeadline<{ id: string; version: string }>({
            sql: SESSION_VERSIONS_SQL,
            params: [ids],
          })
        : Promise.resolve<{ id: string; version: string }[]>([]);
      const recipientRead = requests.length
        ? this.database.queryWithDeadline<ResourceRecipient>({
            sql: RESOURCE_RECIPIENTS_SQL,
            params: [JSON.stringify(requests)],
          })
        : Promise.resolve<ResourceRecipient[]>([]);
      const [rows, resourceRows] = await Promise.all([
        sessionRead,
        recipientRead,
      ]);
      for (const row of resourceRows) {
        let recipients = audiences.get(row.job);
        if (!recipients) {
          recipients = new Map();
          audiences.set(row.job, recipients);
        }
        recipients.set(row.session_id, row);
      }
      if (this.admissionGeneration() === null) return;
      const versions = new Map(
        rows.map(({ id, version }): [string, string] => [id, version]),
      );
      const unscopedSessions = new Set(ids);
      for (const [socket, identity] of candidates) {
        if (!socket.connected || !unscopedSessions.has(identity.sessionId))
          continue;
        if (
          identity.expiresAt > Date.now() &&
          versions.get(identity.sessionId) === identity.authorizationVersion
        ) {
          allowed.add(socket);
        } else {
          socket.disconnect(true);
        }
      }
    } catch {
      audiences.clear();
      this.logger.warn(
        'Realtime authorization unavailable; discarding delivery batch',
      );
    } finally {
      // A local revocation notification can arrive while a batch is awaiting the database.
      this.finishDeliveries(
        batch,
        this.admissionGeneration() !== null ? allowed : new Set(),
        this.admissionGeneration() !== null ? audiences : undefined,
      );
      this.deliveryScheduled = false;
      this.scheduleDelivery();
    }
  }

  private enqueue(
    sockets: Socket[],
    complete: Delivery['complete'],
    change?: ResourceChange,
  ) {
    if (
      sockets.length === 0 ||
      this.admissionGeneration() === null ||
      this.pendingDeliveries.length >= MAX_PENDING_DELIVERIES
    ) {
      complete(new Set());
      return;
    }
    this.pendingDeliveries.push({ sockets, complete, change });
    this.scheduleDelivery();
  }

  authorize(socket: Socket): Promise<boolean> {
    return new Promise((resolve) => {
      this.enqueue([socket], (allowed) =>
        resolve(allowed.has(socket) && socket.connected),
      );
    });
  }

  emitToRooms(
    rooms: string | string[],
    event: string,
    payload: unknown,
    sender?: Socket,
    excludeSender = true,
  ) {
    const namespace = this.server?.sockets;
    if (!namespace) return;
    const roomList = Array.isArray(rooms) ? rooms : [rooms];
    const recipients = new Set<Socket>();
    for (const room of roomList) {
      for (const id of namespace.adapter.rooms.get(room) ?? []) {
        const recipient = namespace.sockets.get(id);
        if (recipient && (recipient !== sender || !excludeSender))
          recipients.add(recipient);
      }
    }
    if (recipients.size === 0) return;
    this.enqueue(
      sender ? [...recipients, sender] : [...recipients],
      (allowed) => {
        if (sender && !allowed.has(sender)) return;
        for (const recipient of recipients) {
          if (
            recipient.connected &&
            allowed.has(recipient) &&
            roomList.some((room) => recipient.rooms.has(room))
          ) {
            recipient.emit(event, payload);
          }
        }
      },
    );
  }

  emitToUsers(userIds: number[], event: string, payload: unknown) {
    this.emitToRooms(userIds.map(userRoom), event, payload);
  }

  emitToWorkspace(workspaceId: number, event: string, payload: unknown) {
    this.emitToRooms(workspaceRoom(workspaceId), event, payload);
  }

  emitResourceChange(change: ResourceChange) {
    const messages: ResourceChange[] = [];
    if (change.kind === 'board' && change.deletedMembers?.length) {
      const members = change.deletedMembers;
      messages.push({ ...change, deletedMembers: [] });
      // PostgreSQL notifications have an 8 KB limit. Members can overlap the
      // owner or broad role audience. Client invalidation is idempotent.
      for (let index = 0; index < members.length; index += 300) {
        messages.push({
          ...change,
          deletedMembersOnly: true,
          deletedMembers: members.slice(index, index + 300),
        });
      }
    } else {
      messages.push(change);
    }
    void this.database
      .queryWithDeadline({
        sql: 'select pg_notify($1, message) from unnest($2::text[]) as notice(message)',
        params: [
          RESOURCE_CHANNEL,
          messages.map((message) => JSON.stringify(message)),
        ],
      })
      .catch(() =>
        this.logger.warn('Could not publish realtime resource change'),
      );
  }

  private queueResourceChange(change: ResourceChange) {
    const namespace = this.server?.sockets;
    if (!namespace) return;
    const room = workspaceRoom(change.workspaceId);
    const sockets = [...(namespace.adapter.rooms.get(room) ?? [])].flatMap(
      (id) => namespace.sockets.get(id) ?? [],
    );
    this.enqueue(
      sockets,
      (_, recipients) => {
        for (const socket of sockets) {
          const identity = socketIdentity(socket);
          if (!identity || !socket.connected || !socket.rooms.has(room))
            continue;
          const recipient = recipients?.get(identity.sessionId);
          if (
            identity.expiresAt <= Date.now() ||
            recipient?.version !== identity.authorizationVersion
          )
            continue;
          const { workspaceId, kind, action, id } = change;
          if (kind === 'meeting') {
            socket.emit('meeting_changed', { workspaceId });
            continue;
          }
          socket.emit(
            kind === 'task' ? 'task_changed' : 'board_changed',
            recipient.visible
              ? {
                  workspaceId,
                  action,
                  [kind === 'task' ? 'taskId' : 'boardId']: id,
                }
              : { workspaceId },
          );
        }
      },
      change,
    );
  }

  async isOnline(userId: number) {
    if (!this.server) return false;
    const sockets = await this.server.in(userRoom(userId)).fetchSockets();
    return sockets.length > 0;
  }

  /** True when the user currently has a socket joined to the given room (e.g. an open chat). */
  async isUserInRoom(room: string, userId: number): Promise<boolean> {
    if (!this.server || !room) return false;
    const sockets = await this.server.in(room).fetchSockets();
    return sockets.some((s) => s.rooms.has(userRoom(userId)));
  }
}

@Global()
@Module({
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
