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
import { MessageService } from './message.service';
import { ConversationService } from './conversation.service';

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

function toIso(date: Date): string {
  return typeof date === 'string' ? date : (date as Date).toISOString();
}

@WebSocketGateway({
  cors: { origin: true },
  namespace: '/',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly messages: MessageService,
    private readonly conversations: ConversationService,
  ) {}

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

  @SubscribeMessage('conversation:list')
  async handleConversationList(client: AuthenticatedSocket): Promise<{ conversations: unknown[] } | { error: string }> {
    const userId = client.userId;
    if (!userId) return { error: 'Unauthorized' };
    try {
      const conversations = await this.conversations.listConversations(userId);
      return { conversations };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:get')
  async handleConversationGet(
    client: AuthenticatedSocket,
    payload: { conversationId?: string },
  ): Promise<{ conversation: unknown } | { error: string }> {
    const userId = client.userId;
    const id = payload?.conversationId;
    if (!userId) return { error: 'Unauthorized' };
    if (!id || typeof id !== 'string') return { error: 'conversationId is required' };
    try {
      const conversation = await this.conversations.getConversation(id, userId);
      return { conversation };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:messages')
  async handleConversationMessages(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; before?: string; limit?: number },
  ): Promise<{ messages: unknown[] } | { error: string }> {
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    if (!userId) return { error: 'Unauthorized' };
    if (!conversationId || typeof conversationId !== 'string') return { error: 'conversationId is required' };
    try {
      const limit = payload?.limit != null ? Math.max(1, Math.min(100, payload.limit)) : undefined;
      const messages = await this.messages.listMessages({
        conversationId,
        userId,
        beforeId: payload?.before,
        limit,
      });
      return { messages: messages.map((m) => ({ ...m, createdAt: toIso(m.createdAt as Date) })) };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      return { error: msg };
    }
  }

  @SubscribeMessage('message:send')
  async handleMessageSend(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; content?: string },
  ): Promise<{ message: ChatMessagePayload } | { error: string }> {
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const content = payload?.content ?? '';
    if (!userId) return { error: 'Unauthorized' };
    if (!conversationId || typeof conversationId !== 'string') return { error: 'conversationId is required' };
    try {
      const message = await this.messages.sendMessage(conversationId, userId, content);
      const payloadOut: ChatMessagePayload = {
        ...message,
        createdAt: toIso(message.createdAt as Date),
      };
      this.emitNewMessage(conversationId, payloadOut);
      return { message: payloadOut };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:read')
  async handleConversationRead(
    client: AuthenticatedSocket,
    payload: { conversationId?: string },
  ): Promise<{ lastReadAt: string } | { error: string }> {
    const userId = client.userId;
    const id = payload?.conversationId;
    if (!userId) return { error: 'Unauthorized' };
    if (!id || typeof id !== 'string') return { error: 'conversationId is required' };
    try {
      const lastReadAt = await this.conversations.markAsRead(id, userId);
      this.emitReadStatus(id, userId, lastReadAt);
      return { lastReadAt: lastReadAt.toISOString() };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:direct')
  async handleConversationDirect(
    client: AuthenticatedSocket,
    payload: { otherUserId?: string },
  ): Promise<{ id: string } | { error: string }> {
    const userId = client.userId;
    const otherUserId = payload?.otherUserId ?? '';
    if (!userId) return { error: 'Unauthorized' };
    try {
      const convo = await this.conversations.getOrCreateDirect(userId, otherUserId);
      return { id: convo.id };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      return { error: msg };
    }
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
