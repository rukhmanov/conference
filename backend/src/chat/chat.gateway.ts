import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import type { JwtPayload } from '../auth/jwt-auth.guard';

/** Payload для события нового сообщения (то же, что возвращает API messages) */
export interface ChatMessagePayload {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: string;
}

/** Расширение Socket с полем user после аутентификации */
interface AuthenticatedSocket extends Socket {
  userId?: string;
}

@WebSocketGateway({
  cors: { origin: true },
  namespace: '/',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(private readonly jwtService: JwtService) {}

  handleConnection(client: AuthenticatedSocket): void {
    const token =
      client.handshake.auth?.token ??
      client.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '') ??
      null;
    if (!token) {
      client.disconnect();
      return;
    }
    try {
      const payload = this.jwtService.verify<JwtPayload>(token);
      if (!payload?.sub) {
        client.disconnect();
        return;
      }
      client.userId = payload.sub;
    } catch {
      client.disconnect();
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    // при выходе комнаты не храним — клиент сам leave
  }

  /**
   * Подписка на диалог: клиент входит в комнату conversation:{id}.
   * События новых сообщений приходят в эту комнату.
   */
  @SubscribeMessage('conversation:join')
  handleJoinConversation(
    client: AuthenticatedSocket,
    payload: { conversationId: string },
  ): void {
    const id = payload?.conversationId;
    if (!id || typeof id !== 'string') return;
    const room = `conversation:${id}`;
    client.join(room);
  }

  @SubscribeMessage('conversation:leave')
  handleLeaveConversation(
    client: AuthenticatedSocket,
    payload: { conversationId: string },
  ): void {
    const id = payload?.conversationId;
    if (!id || typeof id !== 'string') return;
    client.leave(`conversation:${id}`);
  }

  /**
   * Typing indicator: рассылаем в комнату диалога (кроме отправителя).
   */
  @SubscribeMessage('typing')
  handleTyping(
    client: AuthenticatedSocket,
    payload: { conversationId: string; isTyping: boolean },
  ): void {
    const { conversationId, isTyping } = payload ?? {};
    if (!conversationId || typeof conversationId !== 'string') return;
    const room = `conversation:${conversationId}`;
    client.to(room).emit('typing', {
      userId: client.userId,
      isTyping: !!isTyping,
    });
  }

  /**
   * Вызывается из ConversationsController после сохранения сообщения.
   * Рассылает новое сообщение всем подписчикам диалога.
   */
  emitNewMessage(conversationId: string, message: ChatMessagePayload): void {
    const room = `conversation:${conversationId}`;
    this.server.to(room).emit('message', message);
  }

  /**
   * Рассылает статус прочтения в комнату диалога (включая отправителя).
   */
  emitReadStatus(conversationId: string, userId: string, lastReadAt: Date): void {
    const room = `conversation:${conversationId}`;
    this.server.to(room).emit('read-status', {
      userId,
      lastReadAt: lastReadAt.toISOString(),
    });
  }
}
