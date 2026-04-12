import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { Observable, Subject } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import type { ConversationListItem } from './chat-api.service';
import { ConversationListRefreshService } from './conversation-list-refresh.service';
import { ContactsRealtimeService } from './contacts-realtime.service';

export type FriendshipChangedEvent =
  | { kind: 'blocked'; blockedByUserId: string; conversationId: string | null }
  | { kind: 'unblocked'; unblockedByUserId: string; conversationId: string | null };

export interface ChatMessageAttachment {
  type: 'image' | 'video' | 'voice';
  key: string;
  url?: string;
  durationMs?: number;
}

export interface ReplyToSnapshot {
  id: string;
  content: string;
  senderId: string;
}

export interface ForwardedFromSnapshot {
  messageId: string;
  senderId: string;
  senderDisplayName: string;
}

export interface MessageReactionGroup {
  emoji: string;
  userIds: string[];
  count: number;
}

export interface IncomingChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  seq: number;
  content: string;
  attachments?: ChatMessageAttachment[];
  createdAt: string;
  editedAt?: string | null;
  replyToId?: string | null;
  replyTo?: ReplyToSnapshot;
  forwardedFrom?: ForwardedFromSnapshot;
  reactions?: MessageReactionGroup[];
}

/** Закреплённое сообщение в шапке диалога. */
export type PinnedMessagePreview = {
  id: string;
  content: string;
  senderId: string;
  seq: number;
};

export interface SearchResult {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: string;
}

export interface TypingPayload {
  conversationId: string;
  userId: string;
  isTyping: boolean;
}

export interface ReadStatusPayload {
  conversationId: string;
  userId: string;
  lastReadSeq: number;
  /** Для userId: непрочитанные «от других» после этого read (сервер). */
  unreadCount?: number;
}

/** Стили DevTools: исходящий, push с сервера, ACK-ответ, ошибка, служебные. */
const SK_OUT = 'color:#15803d;font-weight:700';
const SK_IN = 'color:#1d4ed8;font-weight:700';
const SK_ACK_OK = 'color:#0f766e;font-weight:700';
const SK_ACK_ERR = 'color:#b91c1c;font-weight:700';
const SK_META = 'color:#475569;font-weight:600';

function socketTrafficOn(): boolean {
  return environment.socketTrafficLog === true;
}

/** Клиент → сервер (emit без ответа или перед ack). */
function logSocketOut(event: string, payload?: unknown): void {
  if (!socketTrafficOn()) return;
  console.log('%c→ OUT%c ' + event, SK_OUT, 'color:inherit;font-weight:400', payload ?? '');
}

/** Сервер → клиент (событие без запроса). */
function logSocketIn(event: string, payload?: unknown): void {
  if (!socketTrafficOn()) return;
  console.log('%c← IN%c ' + event, SK_IN, 'color:inherit;font-weight:400', payload ?? '');
}

/** Ответ сервера на emit с callback (ack): успех. */
function logSocketAckOk(event: string, payload?: unknown): void {
  if (!socketTrafficOn()) return;
  console.log('%c← ACK ✓%c ' + event, SK_ACK_OK, 'color:inherit;font-weight:400', payload ?? '');
}

/** Ответ сервера на emit с callback: { error: ... }. */
function logSocketAckErr(event: string, payload?: unknown): void {
  if (!socketTrafficOn()) return;
  console.log('%c← ACK ✗%c ' + event, SK_ACK_ERR, 'color:inherit;font-weight:400', payload ?? '');
}

function logSocketMeta(message: string, kind: 'ok' | 'err' | 'info' = 'info'): void {
  if (!socketTrafficOn()) return;
  const s = kind === 'ok' ? SK_OUT : kind === 'err' ? SK_ACK_ERR : SK_META;
  console.log('%c◇ ' + message, s);
}

/** Событие storage в других вкладках браузера для перезагрузки списка чатов. */
export const CHAT_TAB_SYNC_STORAGE_KEY = 'dialogium_chat_tabsync';

@Injectable({ providedIn: 'root' })
export class ChatSocketService implements OnDestroy {
  private convListRefresh = inject(ConversationListRefreshService);
  private contactsRealtime = inject(ContactsRealtimeService);

  private socket: Socket | null = null;
  private token: string | null = null;
  private connecting = false;

  /**
   * Диалоги из последнего списка чатов: подписка сохраняется при уходе на «Контакты» / другой таб Ionic,
   * иначе сокет выходит из всех conversation:* и перестаёт получать message/read-status.
   */
  private listSubscriptionIds = new Set<string>();
  private bumpListTimer: ReturnType<typeof setTimeout> | null = null;

  private friendshipChangedSubject = new Subject<FriendshipChangedEvent>();
  /** Блок / разблок с сервера (другая сторона) — обновить UI без ожидания list. */
  readonly friendshipChanged$ = this.friendshipChangedSubject.asObservable();

  /** Новое сообщение в диалоге (от других участников) */
  private messageSubject = new Subject<IncomingChatMessage>();
  readonly message$ = this.messageSubject.asObservable();

  /** Typing indicator по conversationId → Set<userId> */
  private typingSubject = new Subject<{ conversationId: string; userId: string; isTyping: boolean }>();
  readonly typing$ = this.typingSubject.asObservable();

  /** Статус прочтения: userId обновил lastReadSeq в диалоге */
  private readStatusSubject = new Subject<{
    conversationId: string;
    userId: string;
    lastReadSeq: number;
    unreadCount?: number;
  }>();
  readonly readStatus$ = this.readStatusSubject.asObservable();

  /** Удаление сообщений в диалоге (сервер прислал message:deleted) */
  private messageDeletedSubject = new Subject<{ conversationId: string; messageIds: string[] }>();
  readonly messageDeleted$ = this.messageDeletedSubject.asObservable();

  /** Редактирование сообщения (сервер прислал message:updated) */
  private messageUpdatedSubject = new Subject<{ conversationId: string; message: IncomingChatMessage }>();
  readonly messageUpdated$ = this.messageUpdatedSubject.asObservable();

  private conversationPinnedSubject = new Subject<{
    conversationId: string;
    pinnedMessage: PinnedMessagePreview | null;
  }>();
  readonly conversationPinned$ = this.conversationPinnedSubject.asObservable();

  private messageReactionsSubject = new Subject<{
    conversationId: string;
    messageId: string;
    reactions: MessageReactionGroup[];
  }>();
  readonly messageReactions$ = this.messageReactionsSubject.asObservable();

  /** userId пользователей с хотя бы одним активным сокетом (вкладка открыта и чат подключён). */
  private onlineUserIdsState = signal<ReadonlySet<string>>(new Set());
  readonly onlineUserIds = this.onlineUserIdsState.asReadonly();

  /** ISO lastSeenAt с сервера (обновляется по `user:offline`). */
  private lastSeenAtByUserIdState = signal<ReadonlyMap<string, string>>(new Map());
  readonly lastSeenAtByUserId = this.lastSeenAtByUserIdState.asReadonly();

  /** Последний известный lastSeenAt для пользователя (событие offline или дольше — из загрузки диалога). */
  lastSeenAtForUser(userId: string): string | null {
    return this.lastSeenAtByUserIdState().get(userId) ?? null;
  }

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
    this.joinedConversationCounts.clear();
    this.socket = io(environment.socketUrl, {
      path: '/socket.io',
      auth: { token: authToken },
      transports:
        environment.socketTransportOrder ?? (['websocket', 'polling'] as ('polling' | 'websocket')[]),
    });

    this.socket.on('connect', () => {
      this.connecting = false;
      logSocketMeta('socket connected', 'ok');
      this.rejoinListSubscriptionRoomsAfterConnect();
    });
    this.socket.on('disconnect', (reason: string) => {
      logSocketMeta('socket disconnect: ' + reason, 'info');
    });
    this.socket.on('connect_error', (err: Error & { message?: string }) => {
      this.connecting = false;
      logSocketMeta('socket connect_error: ' + (err?.message ?? String(err)), 'err');
    });
    this.socket.on('reconnect_attempt', (attempt: number) => {
      logSocketMeta('socket reconnect_attempt #' + attempt, 'info');
    });
    this.socket.on('reconnect', (attempt: number) => {
      logSocketMeta('socket reconnected after ' + attempt + ' attempt(s)', 'ok');
    });
    this.socket.on('reconnect_error', (err: Error & { message?: string }) => {
      logSocketMeta('socket reconnect_error: ' + (err?.message ?? String(err)), 'err');
    });
    this.socket.on('reconnect_failed', () => {
      logSocketMeta('socket reconnect_failed (giving up)', 'err');
    });
    this.socket.on('message', (msg: IncomingChatMessage) => {
      logSocketIn('message', msg);
      this.messageSubject.next(msg);
      this.scheduleConversationListResync('message');
    });
    this.socket.on('typing', (payload: TypingPayload) => {
      logSocketIn('typing', payload);
      this.typingSubject.next({ conversationId: payload.conversationId, userId: payload.userId, isTyping: payload.isTyping });
    });
    this.socket.on('read-status', (payload: ReadStatusPayload) => {
      logSocketIn('read-status', payload);
      const unreadCount =
        typeof payload.unreadCount === 'number' && Number.isFinite(payload.unreadCount)
          ? payload.unreadCount
          : undefined;
      this.readStatusSubject.next({
        conversationId: payload.conversationId,
        userId: payload.userId,
        lastReadSeq: payload.lastReadSeq,
        ...(unreadCount !== undefined ? { unreadCount } : {}),
      });
      this.scheduleConversationListResync('read-status');
    });
    this.socket.on('message:deleted', (payload: { conversationId: string; messageIds: string[] }) => {
      logSocketIn('message:deleted', payload);
      this.messageDeletedSubject.next(payload);
      this.scheduleConversationListResync('message:deleted');
    });
    this.socket.on('message:updated', (payload: { conversationId: string; message: IncomingChatMessage }) => {
      logSocketIn('message:updated', payload);
      this.messageUpdatedSubject.next(payload);
      this.scheduleConversationListResync('message:updated');
    });
    this.socket.on(
      'conversation:pinned',
      (payload: {
        conversationId?: string;
        pinnedMessage?: PinnedMessagePreview | null;
      }) => {
        logSocketIn('conversation:pinned', payload);
        const conversationId = payload?.conversationId;
        if (typeof conversationId !== 'string' || !conversationId) return;
        const pinned =
          payload?.pinnedMessage === undefined || payload?.pinnedMessage === null
            ? null
            : payload.pinnedMessage;
        this.conversationPinnedSubject.next({ conversationId, pinnedMessage: pinned });
      },
    );
    this.socket.on(
      'message:reactions',
      (payload: {
        conversationId?: string;
        messageId?: string;
        reactions?: MessageReactionGroup[];
      }) => {
        logSocketIn('message:reactions', payload);
        const conversationId = payload?.conversationId;
        const messageId = payload?.messageId;
        if (typeof conversationId !== 'string' || typeof messageId !== 'string') return;
        this.messageReactionsSubject.next({
          conversationId,
          messageId,
          reactions: Array.isArray(payload?.reactions) ? payload.reactions : [],
        });
      },
    );
    this.socket.on('presence:snapshot', (payload: { userIds?: string[] }) => {
      logSocketIn('presence:snapshot', payload);
      const ids = (payload?.userIds ?? []).filter((x): x is string => typeof x === 'string' && !!x);
      this.onlineUserIdsState.set(new Set(ids));
    });
    this.socket.on('user:online', (payload: { userId?: string }) => {
      logSocketIn('user:online', payload);
      const userId = payload?.userId;
      if (typeof userId !== 'string' || !userId) return;
      const next = new Set(this.onlineUserIdsState());
      next.add(userId);
      this.onlineUserIdsState.set(next);
      const nextSeen = new Map(this.lastSeenAtByUserIdState());
      nextSeen.delete(userId);
      this.lastSeenAtByUserIdState.set(nextSeen);
    });
    this.socket.on('user:offline', (payload: { userId?: string; lastSeenAt?: string }) => {
      logSocketIn('user:offline', payload);
      const userId = payload?.userId;
      if (typeof userId !== 'string' || !userId) return;
      const next = new Set(this.onlineUserIdsState());
      next.delete(userId);
      this.onlineUserIdsState.set(next);
      const lastSeenAt = payload?.lastSeenAt;
      if (typeof lastSeenAt === 'string' && lastSeenAt) {
        const nextSeen = new Map(this.lastSeenAtByUserIdState());
        nextSeen.set(userId, lastSeenAt);
        this.lastSeenAtByUserIdState.set(nextSeen);
      }
    });

    this.socket.on(
      'friendship:blocked',
      (payload: { blockedByUserId?: string; conversationId?: string | null }) => {
        logSocketIn('friendship:blocked', payload);
        const blockedByUserId =
          typeof payload?.blockedByUserId === 'string' ? payload.blockedByUserId : '';
        const conversationId =
          typeof payload?.conversationId === 'string' && payload.conversationId
            ? payload.conversationId
            : null;
        if (blockedByUserId) {
          const next = new Set(this.onlineUserIdsState());
          next.delete(blockedByUserId);
          this.onlineUserIdsState.set(next);
        }
        this.friendshipChangedSubject.next({
          kind: 'blocked',
          blockedByUserId,
          conversationId,
        });
        this.convListRefresh.invalidate();
      },
    );

    this.socket.on(
      'friendship:unblocked',
      (payload: { unblockedByUserId?: string; conversationId?: string | null }) => {
        logSocketIn('friendship:unblocked', payload);
        const unblockedByUserId =
          typeof payload?.unblockedByUserId === 'string' ? payload.unblockedByUserId : '';
        const conversationId =
          typeof payload?.conversationId === 'string' && payload.conversationId
            ? payload.conversationId
            : null;
        this.friendshipChangedSubject.next({
          kind: 'unblocked',
          unblockedByUserId,
          conversationId,
        });
        this.convListRefresh.invalidate();
      },
    );

    this.socket.on('contacts:sync', (payload: unknown) => {
      logSocketIn('contacts:sync', payload);
      this.contactsRealtime.applyContactsSyncPayload(payload);
    });
  }

  /**
   * Обновить списки чатов на всех вкладках/экземплярах shell: новый диалог, рассинхрон, второй таб браузера.
   */
  private scheduleConversationListResync(_reason: string): void {
    if (this.bumpListTimer != null) {
      clearTimeout(this.bumpListTimer);
    }
    this.bumpListTimer = setTimeout(() => {
      this.bumpListTimer = null;
      this.convListRefresh.invalidate();
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(CHAT_TAB_SYNC_STORAGE_KEY, String(Date.now()));
        }
      } catch {
        /* приватный режим и т.п. */
      }
    }, 450);
  }

  /** Синхронизация комнаты сокета с текущим списком диалогов (маска живёт в сервисе, не в ChatShell). */
  syncListConversationRooms(conversationIds: string[]): void {
    if (!this.socket?.connected) {
      const next = new Set(conversationIds.filter((id) => typeof id === 'string' && id));
      this.listSubscriptionIds = next;
      return;
    }
    const next = new Set(conversationIds.filter((id) => typeof id === 'string' && id));
    for (const id of this.listSubscriptionIds) {
      if (!next.has(id)) {
        this.leaveConversation(id);
      }
    }
    for (const id of next) {
      if (!this.listSubscriptionIds.has(id)) {
        this.joinConversation(id);
      }
    }
    this.listSubscriptionIds = next;
  }

  /** После переподключения сервер забыл комнаты — восстанавливаем подписки по последнему списку чатов. */
  private rejoinListSubscriptionRoomsAfterConnect(): void {
    if (!this.socket?.connected || this.listSubscriptionIds.size === 0) return;
    for (const id of this.listSubscriptionIds) {
      const prev = this.joinedConversationCounts.get(id) ?? 0;
      if (prev > 0) continue;
      this.joinedConversationCounts.set(id, 1);
      logSocketOut('conversation:join', { conversationId: id });
      this.socket.emit('conversation:join', { conversationId: id });
    }
  }

  private currentConversationId: string | null = null;
  /** Счётчик ссылок на join: один и тот же сокет может быть подписан на комнату из разных компонентов. */
  private joinedConversationCounts = new Map<string, number>();

  /** Подписаться на диалог: входить в комнату и слушать сообщения. */
  joinConversation(conversationId: string): void {
    if (!this.socket?.connected) return;
    const prev = this.joinedConversationCounts.get(conversationId) ?? 0;
    this.joinedConversationCounts.set(conversationId, prev + 1);
    if (prev === 0) {
      this.currentConversationId = conversationId;
      logSocketOut('conversation:join', { conversationId });
      this.socket.emit('conversation:join', { conversationId });
    }
  }

  /** Отписаться от диалога. */
  leaveConversation(conversationId: string): void {
    if (!this.socket?.connected) return;
    const prev = this.joinedConversationCounts.get(conversationId) ?? 0;
    if (prev === 0) return;
    if (prev <= 1) {
      this.joinedConversationCounts.delete(conversationId);
      logSocketOut('conversation:leave', { conversationId });
      this.socket.emit('conversation:leave', { conversationId });
      if (this.currentConversationId === conversationId) this.currentConversationId = null;
      return;
    }
    this.joinedConversationCounts.set(conversationId, prev - 1);
  }

  /** Отправить typing indicator. */
  sendTyping(conversationId: string, isTyping: boolean): void {
    logSocketOut('typing', { conversationId, isTyping });
    this.socket?.emit('typing', { conversationId, isTyping });
  }

  private emitWithAck<T>(event: string, payload: unknown): Observable<T> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      logSocketOut(event, payload);
      this.socket.emit(event, payload, (ack: { error?: string } & T) => {
        if (ack?.error) {
          logSocketAckErr(event, ack);
          subscriber.error(new Error(ack.error));
        } else {
          logSocketAckOk(event, ack);
          subscriber.next(ack as T);
        }
        subscriber.complete();
      });
    });
  }

  listConversations(opts?: { archived?: boolean }): Observable<ConversationListItem[]> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      const payload = opts ?? {};
      logSocketOut('conversation:list', payload);
      this.socket.emit(
        'conversation:list',
        payload,
        (ack: { error?: string; conversations?: ConversationListItem[] }) => {
        if (ack?.error) {
          logSocketAckErr('conversation:list', ack);
          subscriber.error(new Error(ack.error));
        } else {
          logSocketAckOk('conversation:list', ack);
          subscriber.next(ack.conversations ?? []);
        }
        subscriber.complete();
        },
      );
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
  ): Observable<(IncomingChatMessage & { id: string })[]> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      const payload = { conversationId, before: params?.before, limit: params?.limit };
      logSocketOut('conversation:messages', payload);
      this.socket.emit(
        'conversation:messages',
        payload,
        (ack: { error?: string; messages?: (IncomingChatMessage & { id: string })[] }) => {
          if (ack?.error) {
            logSocketAckErr('conversation:messages', ack);
            subscriber.error(new Error(ack.error));
          } else {
            logSocketAckOk('conversation:messages', ack);
            subscriber.next(ack.messages ?? []);
          }
          subscriber.complete();
        },
      );
    });
  }

  listMessagesAfter(
    conversationId: string,
    params?: { after?: string; limit?: number },
  ): Observable<(IncomingChatMessage & { id: string })[]> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      const payload = { conversationId, after: params?.after, limit: params?.limit };
      logSocketOut('conversation:messagesAfter', payload);
      this.socket.emit(
        'conversation:messagesAfter',
        payload,
        (ack: { error?: string; messages?: (IncomingChatMessage & { id: string })[] }) => {
          if (ack?.error) {
            logSocketAckErr('conversation:messagesAfter', ack);
            subscriber.error(new Error(ack.error));
          } else {
            logSocketAckOk('conversation:messagesAfter', ack);
            subscriber.next(ack.messages ?? []);
          }
          subscriber.complete();
        },
      );
    });
  }

  searchMessages(
    conversationId: string,
    query: string,
    limit = 20,
  ): Observable<SearchResult[]> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      const payload = { conversationId, query, limit };
      logSocketOut('conversation:search', payload);
      this.socket.emit(
        'conversation:search',
        payload,
        (ack: { error?: string; results?: SearchResult[] }) => {
          if (ack?.error) {
            logSocketAckErr('conversation:search', ack);
            subscriber.error(new Error(ack.error));
          } else {
            logSocketAckOk('conversation:search', ack);
            subscriber.next(ack.results ?? []);
          }
          subscriber.complete();
        },
      );
    });
  }

  getMessagesAround(
    conversationId: string,
    messageId: string,
    opts?: { before?: number; after?: number },
  ): Observable<{ before: IncomingChatMessage[]; anchor: IncomingChatMessage; after: IncomingChatMessage[] }> {
    return new Observable((subscriber) => {
      if (!this.socket?.connected) {
        subscriber.error(new Error('Нет соединения'));
        return;
      }
      const payload = { conversationId, messageId, before: opts?.before, after: opts?.after };
      logSocketOut('conversation:messagesAround', payload);
      this.socket.emit(
        'conversation:messagesAround',
        payload,
        (ack: {
          error?: string;
          before?: IncomingChatMessage[];
          anchor?: IncomingChatMessage;
          after?: IncomingChatMessage[];
        }) => {
          if (ack?.error) {
            logSocketAckErr('conversation:messagesAround', ack);
            subscriber.error(new Error(ack.error));
          } else {
            logSocketAckOk('conversation:messagesAround', ack);
            subscriber.next({
              before: ack.before ?? [],
              anchor: ack.anchor as IncomingChatMessage,
              after: ack.after ?? [],
            });
          }
          subscriber.complete();
        },
      );
    });
  }

  sendMessage(
    conversationId: string,
    content: string,
    attachments?: ChatMessageAttachment[],
    replyToId?: string | null,
    forward?: { messageId: string; sourceConversationId?: string } | null,
  ): Observable<IncomingChatMessage & { id: string }> {
    return this.emitWithAck<{ message: IncomingChatMessage & { id: string } }>(
      'message:send',
      {
        conversationId,
        content,
        attachments,
        replyToId,
        ...(forward?.messageId
          ? {
              forwardFromMessageId: forward.messageId,
              ...(forward.sourceConversationId
                ? { forwardFromConversationId: forward.sourceConversationId }
                : {}),
            }
          : {}),
      },
    ).pipe(map((r) => r.message));
  }

  markAsRead(
    conversationId: string,
    lastReadSeq: number,
  ): Observable<{ lastReadSeq: number; unreadCount?: number }> {
    return this.emitWithAck<{ lastReadSeq: number; unreadCount?: number }>('conversation:read', {
      conversationId,
      lastReadSeq,
    });
  }

  setConversationArchived(conversationId: string, archived: boolean): Observable<{ archivedAt: string | null }> {
    return this.emitWithAck<{ archivedAt: string | null }>('conversation:archive', { conversationId, archived });
  }

  pinConversationMessage(
    conversationId: string,
    messageId: string | null,
  ): Observable<{ pinnedMessage: PinnedMessagePreview | null }> {
    return this.emitWithAck<{ pinnedMessage: PinnedMessagePreview | null }>('conversation:pin', {
      conversationId,
      messageId,
    });
  }

  reactToMessage(
    conversationId: string,
    messageId: string,
    emoji: string,
  ): Observable<{ reactions: MessageReactionGroup[] }> {
    return this.emitWithAck<{ reactions: MessageReactionGroup[] }>('message:react', {
      conversationId,
      messageId,
      emoji,
    });
  }

  deleteMessages(conversationId: string, messageIds: string[]): Observable<{ deletedIds: string[] }> {
    return this.emitWithAck<{ deletedIds: string[] }>('message:delete', {
      conversationId,
      messageIds,
    });
  }

  /** Удалить часть вложений: передать keys, которые нужно оставить (порядок как на сервере). */
  patchMessageAttachments(
    conversationId: string,
    messageId: string,
    keepAttachmentKeys: string[],
  ): Observable<
    | { message: IncomingChatMessage & { id: string } }
    | { deletedIds: string[] }
  > {
    return this.emitWithAck<
      | { message: IncomingChatMessage & { id: string } }
      | { deletedIds: string[] }
    >('message:attachments', {
      conversationId,
      messageId,
      keepAttachmentKeys,
    });
  }

  editMessage(
    conversationId: string,
    messageId: string,
    content: string,
  ): Observable<IncomingChatMessage & { id: string }> {
    return this.emitWithAck<{ message: IncomingChatMessage & { id: string } }>(
      'message:edit',
      { conversationId, messageId, content },
    ).pipe(map((r) => r.message));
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
    this.joinedConversationCounts.clear();
    this.listSubscriptionIds.clear();
    if (this.bumpListTimer != null) {
      clearTimeout(this.bumpListTimer);
      this.bumpListTimer = null;
    }
    this.onlineUserIdsState.set(new Set());
    this.lastSeenAtByUserIdState.set(new Map());
    this.contactsRealtime.reset();
  }

  get isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  /** Дождаться подключения перед emit (например `conversation:direct` с экрана профиля). */
  whenReady(timeoutMs = 12_000): Observable<void> {
    return new Observable((subscriber) => {
      if (this.socket?.connected) {
        subscriber.next();
        subscriber.complete();
        return;
      }
      const token =
        this.token ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null);
      if (token) this.connect(token);
      const deadline = Date.now() + timeoutMs;
      const id = window.setInterval(() => {
        if (this.socket?.connected) {
          window.clearInterval(id);
          subscriber.next();
          subscriber.complete();
        } else if (Date.now() >= deadline) {
          window.clearInterval(id);
          subscriber.error(new Error('Нет соединения'));
        }
      }, 50);
      return () => window.clearInterval(id);
    });
  }
}
