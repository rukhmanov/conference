import { Injectable, OnDestroy } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { environment } from '../../environments/environment';
import { Observable, Subject } from 'rxjs';
import { map } from 'rxjs/operators';
import type { ConversationListItem } from './chat-api.service';

export interface IncomingChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: string;
}

export interface TypingPayload {
  userId: string;
  isTyping: boolean;
}

export interface ReadStatusPayload {
  userId: string;
  lastReadAt: string;
}

@Injectable({ providedIn: 'root' })
export class ChatSocketService implements OnDestroy {
  private socket: Socket | null = null;
  private token: string | null = null;
  private connecting = false;

  /** Новое сообщение в диалоге (от других участников) */
  private messageSubject = new Subject<IncomingChatMessage>();
  readonly message$ = this.messageSubject.asObservable();

  /** Typing indicator по conversationId → Set<userId> */
  private typingSubject = new Subject<{ conversationId: string; userId: string; isTyping: boolean }>();
  readonly typing$ = this.typingSubject.asObservable();

  /** Статус прочтения: userId обновил lastReadAt в диалоге */
  private readStatusSubject = new Subject<{ conversationId: string; userId: string; lastReadAt: string }>();
  readonly readStatus$ = this.readStatusSubject.asObservable();

  ngOnDestroy(): void {
    this.disconnect();
  }

  /** Подключиться с JWT (вызывать при наличии токена). */
  connect(authToken: string | null): void {
    if (!authToken) {
      this.disconnect();
      return;
    }
    if (this.socket?.connected && this.token === authToken) return;
    if (this.connecting) return;

    this.token = authToken;
    this.connecting = true;
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = io(environment.socketUrl, {
      path: '/socket.io',
      auth: { token: authToken },
      transports: ['websocket', 'polling'],
    });

    this.socket.on('connect', () => {
      this.connecting = false;
    });
    this.socket.on('connect_error', () => {
      this.connecting = false;
    });
    this.socket.on('message', (msg: IncomingChatMessage) => {
      this.messageSubject.next(msg);
    });
    this.socket.on('typing', (payload: TypingPayload) => {
      const room = this.currentConversationId;
      if (room) this.typingSubject.next({ conversationId: room, userId: payload.userId, isTyping: payload.isTyping });
    });
    this.socket.on('read-status', (payload: ReadStatusPayload) => {
      const room = this.currentConversationId;
      if (room) this.readStatusSubject.next({ conversationId: room, userId: payload.userId, lastReadAt: payload.lastReadAt });
    });
  }

  private currentConversationId: string | null = null;

  /** Подписаться на диалог: входить в комнату и слушать сообщения. */
  joinConversation(conversationId: string): void {
    if (!this.socket?.connected) return;
    this.currentConversationId = conversationId;
    this.socket.emit('conversation:join', { conversationId });
  }

  /** Отписаться от диалога. */
  leaveConversation(conversationId: string): void {
    this.socket?.emit('conversation:leave', { conversationId });
    if (this.currentConversationId === conversationId) this.currentConversationId = null;
  }

  /** Отправить typing indicator. */
  sendTyping(conversationId: string, isTyping: boolean): void {
    this.socket?.emit('typing', { conversationId, isTyping });
  }

  private emitWithAck<T>(event: string, payload: unknown): Observable<T> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      this.socket.emit(event, payload, (ack: { error?: string } & T) => {
        if (ack?.error) {
          subscriber.error(new Error(ack.error));
        } else {
          subscriber.next(ack as T);
        }
        subscriber.complete();
      });
    });
  }

  listConversations(): Observable<ConversationListItem[]> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      this.socket.emit('conversation:list', {}, (ack: { error?: string; conversations?: ConversationListItem[] }) => {
        if (ack?.error) subscriber.error(new Error(ack.error));
        else subscriber.next(ack.conversations ?? []);
        subscriber.complete();
      });
    });
  }

  getConversation(id: string): Observable<unknown> {
    return this.emitWithAck<{ conversation: unknown }>('conversation:get', { conversationId: id }).pipe(
      map((r) => r.conversation),
    );
  }

  listMessages(
    conversationId: string,
    params?: { before?: string; limit?: number },
  ): Observable<{ id: string; conversationId: string; senderId: string; content: string; createdAt: string }[]> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      this.socket.emit(
        'conversation:messages',
        { conversationId, before: params?.before, limit: params?.limit },
        (ack: { error?: string; messages?: { id: string; conversationId: string; senderId: string; content: string; createdAt: string }[] }) => {
          if (ack?.error) subscriber.error(new Error(ack.error));
          else subscriber.next(ack.messages ?? []);
          subscriber.complete();
        },
      );
    });
  }

  sendMessage(
    conversationId: string,
    content: string,
  ): Observable<{ id: string; conversationId: string; senderId: string; content: string; createdAt: string }> {
    return this.emitWithAck<{ message: { id: string; conversationId: string; senderId: string; content: string; createdAt: string } }>(
      'message:send',
      { conversationId, content },
    ).pipe(map((r) => r.message));
  }

  markAsRead(conversationId: string): Observable<{ lastReadAt: string }> {
    return this.emitWithAck<{ lastReadAt: string }>('conversation:read', { conversationId });
  }

  createDirectConversation(otherUserId: string): Observable<{ id: string }> {
    return this.emitWithAck<{ id: string }>('conversation:direct', { otherUserId });
  }

  disconnect(): void {
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.token = null;
    this.connecting = false;
    this.currentConversationId = null;
  }

  get isConnected(): boolean {
    return this.socket?.connected ?? false;
  }
}
