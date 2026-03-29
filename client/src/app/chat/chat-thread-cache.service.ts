import { Injectable } from '@angular/core';
import { readChatSessionOwnerUserId, THREAD_CACHE_STORAGE_PREFIX } from './chat-session-storage';
import type { FriendshipRelation } from '../services/chat-api.service';
import type {
  ChatMessageAttachment,
  IncomingChatMessage,
  MessageReactionGroup,
  PinnedMessagePreview,
} from '../services/chat-socket.service';
import type { DirectBlockStatus } from '../shared/direct-block-status';

/** Участник (как в ChatPage.participantsMap). */
export interface CachedChatParticipantInfo {
  displayName: string;
  username?: string | null;
  avatarUrl?: string | null;
  lastSeenAt?: string | null;
}

export interface CachedChatMessage {
  id: string;
  senderId: string;
  seq: number;
  content: string;
  attachments?: ChatMessageAttachment[];
  createdAt: string;
  editedAt?: string | null;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; senderId: string };
  forwardedFrom?: { messageId: string; senderId: string; senderDisplayName: string };
  reactions?: MessageReactionGroup[];
}

export interface CachedChatThreadState {
  messages: CachedChatMessage[];
  oldestMessageId: string | null;
  newestMessageId: string | null;
  hasMoreHistory: boolean;
  hasMoreNewerHistory: boolean;
  conversationType: 'direct' | 'group' | 'self';
  groupName: string | null;
  groupId: string | null;
  groupAvatarUrl: string | null;
  groupMyRole: 'admin' | 'member' | null;
  directCannotSend: boolean;
  directBlockStatus: DirectBlockStatus | null;
  friendshipWithPartner: FriendshipRelation | null;
  participantsMapEntries: Array<[string, CachedChatParticipantInfo]>;
  participantsWithReadAtEntries: Array<[string, number | null]>;
  friendIds: string[];
  draft: string;
  replyToMessage: CachedChatMessage | null;
  /** С момента введения закрепов; старый кеш может быть без поля. */
  pinnedMessage?: PinnedMessagePreview | null;
  cachedAt: number;
}

const MAX_THREADS = 24;

@Injectable({ providedIn: 'root' })
export class ChatThreadCacheService {
  private readonly cache = new Map<string, CachedChatThreadState>();
  /** Чтобы не перечитывать диск при каждом вызове hydrate с тем же id. */
  private hydratedDiskForUserId: string | null = null;

  constructor() {
    if (typeof queueMicrotask !== 'undefined') {
      queueMicrotask(() => {
        const uid = readChatSessionOwnerUserId();
        if (uid) this.hydrateForUserId(uid);
      });
    }
  }

  get(conversationId: string): CachedChatThreadState | undefined {
    return conversationId ? this.cache.get(conversationId) : undefined;
  }

  put(conversationId: string, state: Omit<CachedChatThreadState, 'cachedAt'>): void {
    if (!conversationId) return;
    const next: CachedChatThreadState = { ...state, cachedAt: Date.now() };
    this.cache.set(conversationId, next);
    this.evictIfNeeded();
    this.persistToStorage();
  }

  /**
   * Восстановить кэш потоков с диска (после холодного старта iOS / перезагрузки вкладки).
   */
  hydrateForUserId(userId: string): void {
    if (!userId || typeof localStorage === 'undefined') return;
    if (this.hydratedDiskForUserId === userId) return;
    this.hydratedDiskForUserId = userId;
    try {
      const raw = localStorage.getItem(THREAD_CACHE_STORAGE_PREFIX + userId);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { threads?: Record<string, CachedChatThreadState> };
      const rec = parsed?.threads;
      if (!rec || typeof rec !== 'object') return;
      this.cache.clear();
      for (const [k, v] of Object.entries(rec)) {
        if (v && typeof v === 'object' && Array.isArray(v.messages)) {
          this.cache.set(k, v as CachedChatThreadState);
        }
      }
    } catch {
      /* битый JSON / квота */
    }
  }

  /**
   * @param persistedUserId — до очистки localStorage при выходе; иначе читается из сессии.
   */
  clear(persistedUserId?: string | null): void {
    const uid = persistedUserId ?? readChatSessionOwnerUserId();
    this.cache.clear();
    this.hydratedDiskForUserId = null;
    if (uid && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(THREAD_CACHE_STORAGE_PREFIX + uid);
      } catch {
        /* ignore */
      }
    }
  }

  remove(conversationId: string): void {
    if (conversationId) this.cache.delete(conversationId);
    this.persistToStorage();
  }

  private persistToStorage(): void {
    const userId = readChatSessionOwnerUserId();
    if (!userId || typeof localStorage === 'undefined') return;
    try {
      const threads: Record<string, CachedChatThreadState> = {};
      for (const [k, v] of this.cache.entries()) threads[k] = v;
      localStorage.setItem(
        THREAD_CACHE_STORAGE_PREFIX + userId,
        JSON.stringify({ threads, savedAt: Date.now() }),
      );
    } catch {
      /* quota / приватный режим */
    }
  }

  private evictIfNeeded(): void {
    while (this.cache.size > MAX_THREADS) {
      let oldestKey = '';
      let oldestAt = Infinity;
      for (const [k, v] of this.cache.entries()) {
        if (v.cachedAt < oldestAt) {
          oldestAt = v.cachedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) this.cache.delete(oldestKey);
    }
  }

  /** Новое сообщение в любом закешированном диалоге (пока не на экране — кеш актуальнее). */
  applyIncomingMessage(msg: IncomingChatMessage & { id: string }): void {
    const e = this.cache.get(msg.conversationId);
    if (!e) return;
    if (e.messages.some((m) => m.id === msg.id)) return;
    e.messages = [...e.messages, { ...msg, reactions: msg.reactions ?? [] }];
    e.newestMessageId = msg.id;
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  applyMessageUpdated(conversationId: string, message: IncomingChatMessage & { id: string }): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.messages = e.messages.map((m) =>
      m.id === message.id
        ? {
            ...m,
            content: message.content,
            attachments: message.attachments,
            replyToId: message.replyToId,
            replyTo: message.replyTo,
            editedAt: message.editedAt ?? null,
            forwardedFrom: message.forwardedFrom,
            reactions: message.reactions ?? m.reactions ?? [],
          }
        : m,
    );
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  applyMessageDeleted(conversationId: string, messageIds: string[]): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    const idSet = new Set(messageIds);
    e.messages = e.messages.filter((m) => !idSet.has(m.id));
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  applyMessageReactions(
    conversationId: string,
    messageId: string,
    reactions: MessageReactionGroup[],
  ): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.messages = e.messages.map((m) =>
      m.id === messageId ? { ...m, reactions: reactions.slice() } : m,
    );
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  setPinnedMessage(conversationId: string, pinned: PinnedMessagePreview | null): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.pinnedMessage = pinned;
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  applyReadStatus(conversationId: string, userId: string, lastReadSeq: number): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    const m = new Map(e.participantsWithReadAtEntries);
    m.set(userId, lastReadSeq);
    e.participantsWithReadAtEntries = [...m.entries()];
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  prependOlderMessages(conversationId: string, olderAsc: CachedChatMessage[], newOldestId: string | null): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.messages = [...olderAsc, ...e.messages];
    if (newOldestId) e.oldestMessageId = newOldestId;
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  appendNewerMessages(conversationId: string, newerAsc: CachedChatMessage[], newNewestId: string | null): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.messages = [...e.messages, ...newerAsc];
    if (newNewestId) e.newestMessageId = newNewestId;
    e.cachedAt = Date.now();
    this.persistToStorage();
  }

  /** Обновить флаги пагинации (после догрузки на экране). */
  patchPagination(
    conversationId: string,
    patch: Partial<Pick<CachedChatThreadState, 'hasMoreHistory' | 'hasMoreNewerHistory' | 'oldestMessageId' | 'newestMessageId'>>,
  ): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    Object.assign(e, patch);
    e.cachedAt = Date.now();
    this.persistToStorage();
  }
}
