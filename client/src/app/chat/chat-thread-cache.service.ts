import { Injectable } from '@angular/core';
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

  get(conversationId: string): CachedChatThreadState | undefined {
    return conversationId ? this.cache.get(conversationId) : undefined;
  }

  put(conversationId: string, state: Omit<CachedChatThreadState, 'cachedAt'>): void {
    if (!conversationId) return;
    const next: CachedChatThreadState = { ...state, cachedAt: Date.now() };
    this.cache.set(conversationId, next);
    this.evictIfNeeded();
  }

  clear(): void {
    this.cache.clear();
  }

  remove(conversationId: string): void {
    if (conversationId) this.cache.delete(conversationId);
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
  }

  applyMessageDeleted(conversationId: string, messageIds: string[]): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    const idSet = new Set(messageIds);
    e.messages = e.messages.filter((m) => !idSet.has(m.id));
    e.cachedAt = Date.now();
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
  }

  setPinnedMessage(conversationId: string, pinned: PinnedMessagePreview | null): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.pinnedMessage = pinned;
    e.cachedAt = Date.now();
  }

  applyReadStatus(conversationId: string, userId: string, lastReadSeq: number): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    const m = new Map(e.participantsWithReadAtEntries);
    m.set(userId, lastReadSeq);
    e.participantsWithReadAtEntries = [...m.entries()];
    e.cachedAt = Date.now();
  }

  prependOlderMessages(conversationId: string, olderAsc: CachedChatMessage[], newOldestId: string | null): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.messages = [...olderAsc, ...e.messages];
    if (newOldestId) e.oldestMessageId = newOldestId;
    e.cachedAt = Date.now();
  }

  appendNewerMessages(conversationId: string, newerAsc: CachedChatMessage[], newNewestId: string | null): void {
    const e = this.cache.get(conversationId);
    if (!e) return;
    e.messages = [...e.messages, ...newerAsc];
    if (newNewestId) e.newestMessageId = newNewestId;
    e.cachedAt = Date.now();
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
  }
}
