import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { DatabaseService } from '../database/database.service.js';
import { RealtimeService, sessionRoom, userRoom } from '../common/realtime.js';
import { corsOrigin } from '../config/cors.js';
import {
  AuthenticatedSocketData,
  createSocketAuthMiddleware,
} from '../chat/socket-auth.js';

@WebSocketGateway({ cors: { origin: corsOrigin, credentials: true } })
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection
{
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly dbService: DatabaseService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(server: Server) {
    const authenticate = createSocketAuthMiddleware(
      this.jwtService,
      this.dbService,
    );
    server.use((socket, next) => void authenticate(socket, next));
  }

  async handleConnection(client: Socket) {
    const { userId, sessionId } = client.data as AuthenticatedSocketData;
    if (!userId || !sessionId) {
      client.disconnect();
      return;
    }
    await client.join([userRoom(userId), sessionRoom(sessionId)]);
  }

  sendNotificationToUser(userId: number, notification: unknown) {
    this.realtime.emitToUsers([userId], 'new_notification', notification);
  }
}
