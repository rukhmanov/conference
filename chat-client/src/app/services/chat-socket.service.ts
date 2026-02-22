import { Injectable, OnDestroy } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { environment } from '../../environments/environment';
import { Subject } from 'rxjs';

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
