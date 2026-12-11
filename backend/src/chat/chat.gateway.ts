import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ChatService } from './chat.service.js';
import { DatabaseService } from '../database/database.service.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { corsOrigin } from '../config/cors.js';
import { createSocketAuthMiddleware } from './socket-auth.js';
import { RealtimeService, workspaceRoom } from '../common/realtime.js';

const PRESENCE_STATUSES = new Set(['online', 'away', 'dnd', 'offline']);

interface SocketData {
  userId?: number;
  userName?: string;
  workspaceIds?: number[];
  callRooms?: Set<string>;
}

const presenceRoom = workspaceRoom;

function callRoomOf(room: string) {
  return `call:${room}`;
}

/**
 * Real-time chat, presence and WebRTC signalling. Every room join is authorised against the
 * channel/meeting, relayed events only reach sockets that joined the room, and sender ids in
 * relayed payloads always come from the authenticated socket, never from the client.
 */
@WebSocketGateway({
  // Message size is limited for every gateway by AppIoAdapter; files are uploaded, not sent here.
  cors: { origin: corsOrigin, credentials: true },
})
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ChatGateway.name);
  private readonly onlineUsers = new Map<number, Set<string>>();
  private readonly userStatus = new Map<number, string>();
  private readonly userWorkspaces = new Map<number, number[]>();
  /** call room -> user who started the call (its host) */
  private readonly callHosts = new Map<string, number>();

  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
    private readonly dbService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
    private readonly realtime: RealtimeService,
  ) {}

  private data(client: Socket): SocketData {
    return client.data as SocketData;
  }

  /** The caller's id as the string form clients use in signalling payloads. */
  private senderIdOf(client: Socket) {
    return String(this.data(client).userId);
  }

  private fail(client: Socket, event: string, message: string) {
    this.realtime.emitToRooms(client.id, 'chat_error', { event, message });
    return { ok: false, error: message };
  }

  private errorMessage(err: unknown) {
    return err instanceof Error ? err.message : 'Request failed';
  }

  afterInit(server: Server) {
    this.realtime.attach(server);
    const authenticate = createSocketAuthMiddleware(
      this.jwtService,
      this.dbService,
    );
    server.use((socket, next) => {
      const generation = this.realtime.admissionGeneration();
      if (generation === null) return next(new Error('Realtime unavailable'));
      void authenticate(socket, (error) => {
        if (error) return next(error);
        if (generation !== this.realtime.admissionGeneration()) {
          return next(new Error('Realtime authorization changed'));
        }
        next();
      });
    });
  }

  async handleConnection(client: Socket) {
    const data = this.data(client);
    if (!data.userId) {
      client.disconnect();
      return;
    }
    const userId = data.userId;
    client.use((_packet, next) => {
      void this.realtime.authorize(client).then((allowed) => {
        if (allowed) next();
        else client.disconnect(true);
      });
    });

    const workspaceIds =
      await this.workspacesService.getAccessibleWorkspaceIds(userId);
    if (!client.connected) return;
    data.workspaceIds = workspaceIds;
    data.callRooms = new Set<string>();
    this.userWorkspaces.set(userId, workspaceIds);
    if (workspaceIds.length > 0) {
      await client.join(workspaceIds.map(presenceRoom));
      if (!client.connected) return;
    }

    if (!this.onlineUsers.has(userId)) {
      this.onlineUsers.set(userId, new Set());
    }
    this.onlineUsers.get(userId)!.add(client.id);
    if (!this.userStatus.has(userId)) {
      this.userStatus.set(userId, 'online');
    }

    // Presence is only shared between people who have a workspace in common.
    const visible = new Set(workspaceIds);
    const snapshot: Record<number, string> = {};
    this.userStatus.forEach((status, uid) => {
      if ((this.userWorkspaces.get(uid) ?? []).some((ws) => visible.has(ws))) {
        snapshot[uid] = status;
      }
    });
    this.realtime.emitToRooms(client.id, 'presence_snapshot', snapshot);

    this.broadcastPresence(userId, this.userStatus.get(userId)!);
  }

  handleDisconnect(client: Socket) {
    const { userId, callRooms } = this.data(client);
    if (!userId) return;

    for (const callRoom of callRooms ?? []) {
      this.realtime.emitToRooms(callRoom, 'user_left_call', {
        channelId: callRoom.slice('call:'.length),
        senderId: String(userId),
      });
      void this.releaseCallHost(callRoom, userId);
    }

    const sockets = this.onlineUsers.get(userId);
    if (sockets) {
      sockets.delete(client.id);
      if (sockets.size === 0) {
        this.onlineUsers.delete(userId);
        this.userStatus.delete(userId);
        this.broadcastPresence(userId, 'offline');
        this.userWorkspaces.delete(userId);
      }
    }
  }

  private broadcastPresence(userId: number, status: string) {
    const rooms = (this.userWorkspaces.get(userId) ?? []).map(presenceRoom);
    if (rooms.length > 0) {
      this.realtime.emitToRooms(rooms, 'user_presence', { userId, status });
    }
  }

  @SubscribeMessage('set_presence')
  handleSetPresence(
    @MessageBody() payload: { status?: string },
    @ConnectedSocket() client: Socket,
  ) {
    const { userId } = this.data(client);
    const status = payload?.status;
    if (!userId || !status || !PRESENCE_STATUSES.has(status)) return;
    this.userStatus.set(userId, status);
    this.broadcastPresence(userId, status);
  }

  /** Canonical room for a channel id, or null when the caller may not use it. */
  private async authorizedChatRoom(
    client: Socket,
    channelId: unknown,
  ): Promise<string | null> {
    const { userId } = this.data(client);
    if (!userId || typeof channelId !== 'string' || !channelId) return null;
    const room = this.chatService.getCanonicalDmChannelId(channelId, userId);
    return (await this.chatService.checkChannelAccess(room, userId))
      ? room
      : null;
  }

  /** Room the socket has already joined (for relaying ephemeral events), or null. */
  private joinedRoom(
    client: Socket,
    channelId: unknown,
    call = false,
  ): string | null {
    const { userId } = this.data(client);
    if (!userId || typeof channelId !== 'string' || !channelId) return null;
    const room = this.chatService.getCanonicalDmChannelId(channelId, userId);
    const target = call ? callRoomOf(room) : room;
    return client.rooms.has(target) ? target : null;
  }

  @SubscribeMessage('join_channel')
  async handleJoinChannel(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const room = await this.authorizedChatRoom(client, payload?.channelId);
    if (!room)
      return this.fail(
        client,
        'join_channel',
        'You do not have access to this channel',
      );
    await client.join(room);
    return { ok: true };
  }

  @SubscribeMessage('leave_channel')
  async handleLeaveChannel(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const room = this.joinedRoom(client, payload?.channelId);
    if (room) await client.leave(room);
    return { ok: true };
  }

  @SubscribeMessage('send_message')
  async handleMessage(
    @MessageBody()
    payload: {
      text: string;
      channelId?: string;
      parentId?: number;
      attachment?: unknown;
    },
    @ConnectedSocket() client: Socket,
  ) {
    const { userId } = this.data(client);
    if (!userId) return this.fail(client, 'send_message', 'Not authenticated');
    try {
      const message = await this.chatService.saveMessage(
        userId,
        payload?.text,
        payload?.channelId ?? '',
        payload?.parentId,
        payload?.attachment,
      );
      if (message.channelId) {
        this.realtime.emitToRooms(
          message.channelId,
          'chat_message',
          message,
          client,
          false,
        );
        void this.chatService
          .announceMessage(message)
          .catch((err) =>
            this.logger.error('Failed to announce a new message', err),
          );
      }
      return message;
    } catch (err) {
      return this.fail(client, 'send_message', this.errorMessage(err));
    }
  }

  @SubscribeMessage('edit_message')
  async handleEditMessage(
    @MessageBody() payload: { messageId: number; text: string },
    @ConnectedSocket() client: Socket,
  ) {
    const { userId } = this.data(client);
    if (!userId) return this.fail(client, 'edit_message', 'Not authenticated');
    try {
      const message = await this.chatService.editMessage(
        Number(payload?.messageId),
        userId,
        payload?.text,
      );
      this.realtime.emitToRooms(message.channelId, 'message_edited', {
        messageId: Number(message.id),
        text: message.text,
        isEdited: true,
      });
      return message;
    } catch (err) {
      return this.fail(client, 'edit_message', this.errorMessage(err));
    }
  }

  @SubscribeMessage('delete_message')
  async handleDeleteMessage(
    @MessageBody() payload: { messageId: number },
    @ConnectedSocket() client: Socket,
  ) {
    const { userId } = this.data(client);
    if (!userId)
      return this.fail(client, 'delete_message', 'Not authenticated');
    try {
      const messageId = Number(payload?.messageId);
      const result = await this.chatService.deleteMessage(messageId, userId);
      this.realtime.emitToRooms(result.channelId, 'message_deleted', {
        messageId,
      });
      return { success: true };
    } catch (err) {
      return this.fail(client, 'delete_message', this.errorMessage(err));
    }
  }

  @SubscribeMessage('add_reaction')
  async handleAddReaction(
    @MessageBody() payload: { messageId: number; emoji: string },
    @ConnectedSocket() client: Socket,
  ) {
    const { userId } = this.data(client);
    if (!userId) return this.fail(client, 'add_reaction', 'Not authenticated');
    try {
      const messageId = Number(payload?.messageId);
      const { reactions, channelId } = await this.chatService.addReaction(
        messageId,
        userId,
        payload?.emoji,
      );
      this.realtime.emitToRooms(channelId, 'reaction_updated', {
        messageId,
        reactions,
      });
      return reactions;
    } catch (err) {
      return this.fail(client, 'add_reaction', this.errorMessage(err));
    }
  }

  @SubscribeMessage('typing_start')
  handleTypingStart(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const room = this.joinedRoom(client, payload?.channelId);
    if (!room) return;
    const { userId, userName } = this.data(client);
    this.realtime.emitToRooms(
      room,
      'user_typing_start',
      {
        channelId: room,
        userId,
        userName,
      },
      client,
    );
  }

  @SubscribeMessage('typing_stop')
  handleTypingStop(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const room = this.joinedRoom(client, payload?.channelId);
    if (!room) return;
    this.realtime.emitToRooms(
      room,
      'user_typing_stop',
      {
        channelId: room,
        userId: this.data(client).userId,
      },
      client,
    );
  }

  // --- Calls (WebRTC signalling). Call participants share a separate call:<room> room so that
  // leaving a call never removes anyone from the channel's chat room.

  private async releaseCallHost(callRoom: string, userId: number) {
    if (this.callHosts.get(callRoom) !== userId) return;
    const remaining = await this.server.in(callRoom).fetchSockets();
    const next = remaining.find(
      (s) => (s.data as SocketData).userId !== userId,
    );
    if (next) {
      this.callHosts.set(callRoom, (next.data as SocketData).userId!);
    } else {
      this.callHosts.delete(callRoom);
    }
  }

  private async canHostCall(client: Socket, callRoom: string, room: string) {
    const { userId } = this.data(client);
    if (!userId) return false;
    if (this.callHosts.get(callRoom) === userId) return true;
    return (await this.chatService.getCallRoomAccess(room, userId)).canHost;
  }

  @SubscribeMessage('invite_video_call')
  handleInviteVideoCall(
    @MessageBody()
    payload: { channelId: string; targetId?: string; channelName?: string },
    @ConnectedSocket() client: Socket,
  ) {
    const room = this.joinedRoom(client, payload?.channelId);
    if (!room)
      return this.fail(
        client,
        'invite_video_call',
        'Join the channel before starting a call',
      );
    this.realtime.emitToRooms(
      room,
      'invite_video_call',
      {
        channelName: payload.channelName,
        targetId: payload.targetId,
        channelId: room,
        senderId: this.senderIdOf(client),
        senderName: this.data(client).userName,
      },
      client,
    );
    return { ok: true };
  }

  @SubscribeMessage('join_video_call')
  async handleJoinVideoCall(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const data = this.data(client);
    const { userId, userName } = data;
    data.callRooms ??= new Set<string>();
    const callRooms = data.callRooms;
    if (!userId || typeof payload?.channelId !== 'string') {
      return this.fail(client, 'join_video_call', 'Not authenticated');
    }
    const room = this.chatService.getCanonicalDmChannelId(
      payload.channelId,
      userId,
    );
    const access = await this.chatService.getCallRoomAccess(room, userId);
    if (!access.canJoin) {
      return this.fail(
        client,
        'join_video_call',
        'You do not have access to this call',
      );
    }

    const callRoom = callRoomOf(room);
    if (!this.callHosts.has(callRoom)) {
      this.callHosts.set(callRoom, userId);
    }
    await client.join(callRoom);
    callRooms?.add(callRoom);
    this.realtime.emitToRooms(
      callRoom,
      'join_video_call',
      {
        channelId: payload.channelId,
        senderId: this.senderIdOf(client),
        senderName: userName,
      },
      client,
    );
    return {
      ok: true,
      isHost: this.callHosts.get(callRoom) === userId || access.canHost,
    };
  }

  @SubscribeMessage('leave_video_call')
  async handleLeaveVideoCall(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const callRoom = this.joinedRoom(client, payload?.channelId, true);
    const { userId, callRooms } = this.data(client);
    if (!callRoom || !userId) return { ok: true };
    this.realtime.emitToRooms(
      callRoom,
      'user_left_call',
      {
        channelId: payload.channelId,
        senderId: this.senderIdOf(client),
      },
      client,
    );
    await client.leave(callRoom);
    callRooms?.delete(callRoom);
    await this.releaseCallHost(callRoom, userId);
    return { ok: true };
  }

  @SubscribeMessage('end_meeting_call')
  async handleEndMeetingCall(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const callRoom = this.joinedRoom(client, payload?.channelId, true);
    if (!callRoom)
      return this.fail(client, 'end_meeting_call', 'You are not in this call');
    const room = callRoom.slice('call:'.length);
    if (!(await this.canHostCall(client, callRoom, room))) {
      return this.fail(
        client,
        'end_meeting_call',
        'Only the host can end the call for everyone',
      );
    }
    this.realtime.emitToRooms([room, callRoom], 'meeting_ended', {
      channelId: payload.channelId,
      senderId: this.senderIdOf(client),
    });
    this.callHosts.delete(callRoom);
    return { ok: true };
  }

  @SubscribeMessage('mute_all_participants')
  async handleMuteAllParticipants(
    @MessageBody() payload: { channelId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const callRoom = this.joinedRoom(client, payload?.channelId, true);
    if (!callRoom)
      return this.fail(
        client,
        'mute_all_participants',
        'You are not in this call',
      );
    if (
      !(await this.canHostCall(
        client,
        callRoom,
        callRoom.slice('call:'.length),
      ))
    ) {
      return this.fail(
        client,
        'mute_all_participants',
        'Only the host can mute everyone',
      );
    }
    this.realtime.emitToRooms(
      callRoom,
      'mute_all_participants',
      {
        channelId: payload.channelId,
        senderId: this.senderIdOf(client),
      },
      client,
    );
    return { ok: true };
  }

  @SubscribeMessage('toggle_in_call_chat')
  async handleToggleInCallChat(
    @MessageBody() payload: { channelId: string; isEnabled: boolean },
    @ConnectedSocket() client: Socket,
  ) {
    const callRoom = this.joinedRoom(client, payload?.channelId, true);
    if (!callRoom)
      return this.fail(
        client,
        'toggle_in_call_chat',
        'You are not in this call',
      );
    if (
      !(await this.canHostCall(
        client,
        callRoom,
        callRoom.slice('call:'.length),
      ))
    ) {
      return this.fail(
        client,
        'toggle_in_call_chat',
        'Only the host can change in-call chat',
      );
    }
    this.realtime.emitToRooms(
      callRoom,
      'toggle_in_call_chat',
      {
        channelId: payload.channelId,
        isEnabled: Boolean(payload.isEnabled),
        adminId: this.senderIdOf(client),
      },
      client,
    );
    return { ok: true };
  }

  /** Relays a call event to the other participants, stamped with the real sender. */
  private relayInCall(
    client: Socket,
    event: string,
    payload: { channelId: string } & Record<string, unknown>,
  ) {
    const callRoom = this.joinedRoom(client, payload?.channelId, true);
    if (!callRoom) return;
    this.realtime.emitToRooms(
      callRoom,
      event,
      {
        ...payload,
        senderId: this.senderIdOf(client),
        ...('senderName' in payload
          ? { senderName: this.data(client).userName }
          : {}),
      },
      client,
    );
  }

  @SubscribeMessage('in_call_message')
  handleInCallMessage(
    @MessageBody()
    payload: { channelId: string; text: string; timestamp: string },
    @ConnectedSocket() client: Socket,
  ) {
    this.relayInCall(client, 'in_call_message', { ...payload, senderName: '' });
  }

  /** Shares a file during a call. The file is uploaded first; only its reference is relayed. */
  @SubscribeMessage('in_call_file')
  handleInCallFile(
    @MessageBody()
    payload: { channelId: string; file: unknown; timestamp: string },
    @ConnectedSocket() client: Socket,
  ) {
    const raw = (payload?.file ?? {}) as Record<string, unknown>;
    const fileId = Number(raw.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      return this.fail(client, 'in_call_file', 'Upload the file first');
    }
    this.relayInCall(client, 'in_call_file', {
      channelId: payload.channelId,
      timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : '',
      file: {
        fileId,
        name: typeof raw.name === 'string' ? raw.name.slice(0, 255) : 'file',
        size: typeof raw.size === 'number' ? raw.size : undefined,
        type: typeof raw.type === 'string' ? raw.type.slice(0, 100) : undefined,
      },
      senderName: '',
    });
    return { ok: true };
  }

  @SubscribeMessage('webrtc_offer')
  handleWebRtcOffer(
    @MessageBody()
    payload: { channelId: string; offer: unknown; targetId?: string },
    @ConnectedSocket() client: Socket,
  ) {
    this.relayInCall(client, 'webrtc_offer', payload);
  }

  @SubscribeMessage('webrtc_answer')
  handleWebRtcAnswer(
    @MessageBody()
    payload: { channelId: string; answer: unknown; targetId?: string },
    @ConnectedSocket() client: Socket,
  ) {
    this.relayInCall(client, 'webrtc_answer', payload);
  }

  @SubscribeMessage('webrtc_ice_candidate')
  handleWebRtcIceCandidate(
    @MessageBody()
    payload: { channelId: string; candidate: unknown; targetId?: string },
    @ConnectedSocket() client: Socket,
  ) {
    this.relayInCall(client, 'webrtc_ice_candidate', payload);
  }
}
