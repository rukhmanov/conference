import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { defer, Subject, timer, type Observable } from 'rxjs';
import { finalize, retry } from 'rxjs/operators';
import {
  ChatSocketService,
  type FriendshipChangedEvent,
  type IncomingChatMessage,
} from './chat-socket.service';
import { ConversationListRefreshService } from './conversation-list-refresh.service';
import { ChatApiService, type ConversationListItem } from './chat-api.service';
import { ChatConversationMuteService } from './chat-conversation-mute.service';
import { ChatIncomingMessageSoundService } from './chat-incoming-message-sound.service';
import { AppIconBadgeService } from './app-icon-badge.service';
import { parseDirectBlockStatus } from '../shared/direct-block-status';
import {
  CONVERSATION_LIST_STORAGE_PREFIX,
  readChatSessionOwnerUserId,
} from '../chat/chat-session-storage';

const DEFAULT_FRESH_MS = 30_000;

/** Кеш списка чатов и подписки на сокет: живёт вне ChatShell, чтобы контакты/другие табы не теряли реалтайм. */
@Injectable({ providedIn: 'root' })
export class ConversationListStoreService {
  private chatSocket = inject(ChatSocketService);
  private api = inject(ChatApiService);
  private conversationMute = inject(ChatConversationMuteService);
  private incomingSound = inject(ChatIncomingMessageSoundService);
  private iconBadge = inject(AppIconBadgeService);
  private convListRefresh = inject(ConversationListRefreshService);

  private baseDocumentTitle = '';
  private readonly onVisibilityChange = (): void => this.syncBrowserTabIndicator();
  private lastFetchAt = signal<{ active: number; archived: number }>({ active: 0, archived: 0 });
  /** Уже подтянули снапшот с диска для этого пользователя. */
  private listHydratedForUserId: string | null = null;
  /** True пока идёт начальная подгрузка активного списка (из TabsPage) — ChatShell не дублирует refresh. */
  private bootstrapInFlight = false;
  private shellEmptyRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly processedIncomingMessageIds = new Set<string>();
  private readonly processedIncomingMessageQueue: string[] = [];
  private readonly maxProcessedIncomingMessages = 500;
  private readonly pendingConversationRowFetch = new Set<string>();

  /** После полной подмены списка с сервера — подрезать typing в shell по известным id. */
  readonly listReplaced$ = new Subject<string[]>();

  readonly activeConversations = signal<ConversationListItem[]>([]);
  readonly archivedConversations = signal<ConversationListItem[]>([]);
  archiveViewMode = signal<'active' | 'archived'>('active');
  loading = signal(false);

  readonly conversations = computed(() =>
    this.archiveViewMode() === 'archived' ? this.archivedConversations() : this.activeConversations(),
  );
  readonly chatsUnreadBadge = computed(() => this.getTabUnreadCount(this.activeConversations()));

  readonly showChatListSkeleton = computed(() => this.loading() && this.conversations().length === 0);

  /** Открытый в URL чат — для корректного unread при входящих в фоне. */
  readonly openedConversationId = signal<string | null>(null);

  private currentUserId = signal<string | null>(null);

  private readonly persistListEffect = effect(() => {
    const active = this.activeConversations();
    const archived = this.archivedConversations();
    const mode = this.archiveViewMode();
    const last = this.lastFetchAt();
    const uid = readChatSessionOwnerUserId();
    if (!uid || typeof localStorage === 'undefined') return;
    if (active.length === 0 && archived.length === 0 && last.active === 0 && last.archived === 0) {
      return;
    }
    try {
      localStorage.setItem(
        CONVERSATION_LIST_STORAGE_PREFIX + uid,
        JSON.stringify({
          active,
          archived,
          archiveViewMode: mode,
          lastFetchAt: last,
          savedAt: Date.now(),
        }),
      );
    } catch {
      /* quota */
    }
  });

  constructor() {
    if (typeof document !== 'undefined') {
      this.baseDocumentTitle = document.title || '';
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.api.getMe().subscribe({
      next: (me) => this.currentUserId.set(me?.id ?? null),
      error: () => this.currentUserId.set(null),
    });

    effect(() => {
      const list = this.conversations();
      void this.iconBadge.syncFromConversationList(list);
    });

    this.convListRefresh.listInvalidate$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.invalidatePullActiveSilently());

    this.chatSocket.friendshipChanged$
      .pipe(takeUntilDestroyed())
      .subscribe((ev) => this.applyFriendshipChanged(ev));

    this.chatSocket.message$.pipe(takeUntilDestroyed()).subscribe((msg) => this.onIncomingMessage(msg));
    this.chatSocket.messageUpdated$
      .pipe(takeUntilDestroyed())
      .subscribe(({ conversationId, message }) => this.onMessageUpdated({ conversationId, message }));
    this.chatSocket.messageDeleted$
      .pipe(takeUntilDestroyed())
      .subscribe(({ conversationId, messageIds }) => this.onMessageDeleted({ conversationId, messageIds }));
    if (typeof queueMicrotask !== 'undefined') {
      queueMicrotask(() => {
        const uid = readChatSessionOwnerUserId();
        if (uid) this.hydratePersistedIfNeeded(uid);
      });
    }

    this.chatSocket.readStatus$
      .pipe(takeUntilDestroyed())
      .subscribe(({ conversationId, userId, lastReadSeq, unreadCount }) => {
        const myId = this.currentUserId();
        if (!myId || userId !== myId || !conversationId) return;

        const uc =
          typeof unreadCount === 'number' && Number.isFinite(unreadCount)
            ? Math.max(0, Math.floor(unreadCount))
            : undefined;

        const patch = (list: ConversationListItem[]) =>
          list.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  myLastReadSeq: lastReadSeq,
                  ...(uc !== undefined ? { unreadCount: c.type === 'self' ? 0 : uc } : {}),
                }
              : c,
          );

        this.activeConversations.update(patch);
        this.archivedConversations.update(patch);
        this.syncBrowserTabIndicator();
      });
  }

  setOpenedConversationId(id: string | null): void {
    this.openedConversationId.set(id);
  }

  setArchiveViewMode(mode: 'active' | 'archived'): void {
    this.archiveViewMode.set(mode);
  }

  /**
   * Первая загрузка active-списка с других табов (например сразу «Контакты»).
   */
  bootstrapActiveIfEmpty(): void {
    if (this.activeConversations().length > 0) return;
    if (this.bootstrapInFlight) return;
    this.bootstrapInFlight = true;
    this.fetchConversationList$(false).subscribe({
      next: (rows) => {
        const list = this.sortConversations(rows ?? []);
        this.activeConversations.set(list);
        this.lastFetchAt.update((t) => ({ ...t, active: Date.now() }));
        this.listReplaced$.next(list.map((c) => c.id));
        this.syncBrowserTabIndicator();
      },
      error: () => {
        this.bootstrapInFlight = false;
      },
      complete: () => {
        this.bootstrapInFlight = false;
      },
    });
  }

  /**
   * К свежему кешу — без скелетона; устаревшему — фоновый refetch; пусто — полный refresh.
   */
  ensureFreshOnShellEnter(maxAgeMs = DEFAULT_FRESH_MS): void {
    const mode = this.archiveViewMode();
    const list = mode === 'archived' ? this.archivedConversations() : this.activeConversations();
    const lf = this.lastFetchAt();
    const last = mode === 'archived' ? lf.archived : lf.active;

    if (list.length === 0) {
      if (this.bootstrapInFlight) {
        if (this.shellEmptyRetryTimer == null) {
          this.shellEmptyRetryTimer = setTimeout(() => {
            this.shellEmptyRetryTimer = null;
            this.ensureFreshOnShellEnter(maxAgeMs);
          }, 0);
        }
        return;
      }
      this.refresh();
      return;
    }
    if (Date.now() - last < maxAgeMs) {
      this.loading.set(false);
      this.pullForCurrentModeSilently();
      return;
    }
    this.loading.set(false);
    this.pullForCurrentModeSilently();
  }

  /**
   * Обновить только активный список (например Home без общего loading store и без режима архива).
   */
  syncActiveFromServer(ev?: CustomEvent, onFinally?: () => void): void {
    this.fetchConversationList$(false)
      .pipe(
        finalize(() => {
          (ev?.target as { complete?: () => void } | undefined)?.complete?.();
          onFinally?.();
        }),
      )
      .subscribe({
        next: (rows) => {
          const list = this.sortConversations(rows ?? []);
          this.activeConversations.set(list);
          this.lastFetchAt.update((t) => ({ ...t, active: Date.now() }));
          this.syncBrowserTabIndicator();
          this.listReplaced$.next(list.map((c) => c.id));
        },
        error: () => {},
      });
  }

  refresh(ev?: CustomEvent): void {
    this.loading.set(true);
    const archived = this.archiveViewMode() === 'archived';
    this.fetchConversationList$(archived)
      .pipe(
        finalize(() => {
          this.loading.set(false);
          (ev?.target as { complete?: () => void } | undefined)?.complete?.();
        }),
      )
      .subscribe({
        next: (rows) => {
          const list = this.sortConversations(rows ?? []);
          if (archived) {
            this.archivedConversations.set(list);
            this.lastFetchAt.update((t) => ({ ...t, archived: Date.now() }));
          } else {
            this.activeConversations.set(list);
            this.lastFetchAt.update((t) => ({ ...t, active: Date.now() }));
          }
          this.syncBrowserTabIndicator();
          this.listReplaced$.next(list.map((c) => c.id));
        },
        error: () => {},
      });
  }

  /** Сообщение о прочтении и т.п.: всегда подтягиваем активный список (shell может быть размонтирован). */
  private invalidatePullActiveSilently(): void {
    this.fetchConversationList$(false).subscribe({
      next: (rows) => {
        const list = this.sortConversations(rows ?? []);
        this.activeConversations.set(list);
        this.lastFetchAt.update((t) => ({ ...t, active: Date.now() }));
        this.syncBrowserTabIndicator();
        this.listReplaced$.next(list.map((c) => c.id));
      },
      error: () => {},
    });
  }

  private pullForCurrentModeSilently(): void {
    const archived = this.archiveViewMode() === 'archived';
    this.fetchConversationList$(archived).subscribe({
      next: (rows) => {
        const list = this.sortConversations(rows ?? []);
        if (archived) {
          this.archivedConversations.set(list);
          this.lastFetchAt.update((t) => ({ ...t, archived: Date.now() }));
        } else {
          this.activeConversations.set(list);
          this.lastFetchAt.update((t) => ({ ...t, active: Date.now() }));
        }
        this.syncBrowserTabIndicator();
        this.listReplaced$.next(list.map((c) => c.id));
      },
      error: () => {},
    });
  }

  private fetchConversationList$(archived: boolean): Observable<ConversationListItem[]> {
    return defer(() => this.chatSocket.listConversations({ archived })).pipe(
      retry({
        count: 5,
        delay: (_err, n) => timer(Math.min(10_000, 350 * n * n)),
      }),
    );
  }

  /**
   * @param persistedUserId — перед удалением токенов из localStorage при выходе.
   */
  clear(persistedUserId?: string | null): void {
    const uid = persistedUserId !== undefined ? persistedUserId : readChatSessionOwnerUserId();
    this.activeConversations.set([]);
    this.archivedConversations.set([]);
    this.archiveViewMode.set('active');
    this.loading.set(false);
    this.lastFetchAt.set({ active: 0, archived: 0 });
    this.listHydratedForUserId = null;
    this.currentUserId.set(null);
    this.openedConversationId.set(null);
    this.bootstrapInFlight = false;
    if (this.shellEmptyRetryTimer != null) {
      clearTimeout(this.shellEmptyRetryTimer);
      this.shellEmptyRetryTimer = null;
    }
    if (typeof document !== 'undefined' && this.baseDocumentTitle) {
      document.title = this.baseDocumentTitle;
    }
    if (uid && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(CONVERSATION_LIST_STORAGE_PREFIX + uid);
      } catch {
        /* ignore */
      }
    }
  }

  /** Восстановить списки чатов с диска после перезапуска приложения. */
  hydratePersistedIfNeeded(userId: string): void {
    if (!userId || this.listHydratedForUserId === userId) return;
    this.listHydratedForUserId = userId;
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(CONVERSATION_LIST_STORAGE_PREFIX + userId);
      if (!raw) return;
      const p = JSON.parse(raw) as {
        active?: ConversationListItem[];
        archived?: ConversationListItem[];
        archiveViewMode?: 'active' | 'archived';
        lastFetchAt?: { active: number; archived: number };
      };
      if (Array.isArray(p.active)) this.activeConversations.set(p.active);
      if (Array.isArray(p.archived)) this.archivedConversations.set(p.archived);
      if (p.archiveViewMode === 'active' || p.archiveViewMode === 'archived') {
        this.archiveViewMode.set(p.archiveViewMode);
      }
      if (
        p.lastFetchAt &&
        typeof p.lastFetchAt.active === 'number' &&
        typeof p.lastFetchAt.archived === 'number'
      ) {
        this.lastFetchAt.set(p.lastFetchAt);
      }
    } catch {
      /* битый JSON */
    }
  }

  syncBrowserTabIndicatorFromMutedChange(): void {
    this.syncBrowserTabIndicator();
  }

  private getTabUnreadCount(list: ConversationListItem[]): number {
    const muted = this.conversationMute.mutedIds();
    return list.reduce(
      (acc, c) => (c.type === 'self' || muted.has(c.id) ? acc : acc + (c.unreadCount || 0)),
      0,
    );
  }

  private syncBrowserTabIndicator(): void {
    if (typeof document === 'undefined') return;
    const list = this.conversations();
    const totalUnread = this.getTabUnreadCount(list);
    if (!this.baseDocumentTitle) return;
    if (totalUnread <= 0) {
      document.title = this.baseDocumentTitle;
      return;
    }
    document.title = `(${totalUnread}) ${this.baseDocumentTitle}`;
  }

  private sortConversations(list: ConversationListItem[]): ConversationListItem[] {
    return list.slice().sort((a, b) => {
      const aIsFav = a.type === 'self';
      const bIsFav = b.type === 'self';
      if (aIsFav !== bIsFav) return aIsFav ? -1 : 1;

      const aTime = a.lastMessage?.createdAt ?? a.updatedAt;
      const bTime = b.lastMessage?.createdAt ?? b.updatedAt;
      return new Date(bTime).getTime() - new Date(aTime).getTime();
    });
  }

  private applyFriendshipChanged(ev: FriendshipChangedEvent): void {
    if (ev.kind === 'unblocked') {
      const { unblockedByUserId, conversationId } = ev;
      if (!unblockedByUserId && !conversationId) return;
      const allBefore = [...this.activeConversations(), ...this.archivedConversations()];
      const cid =
        conversationId ??
        allBefore.find((c) => c.type === 'direct' && c.otherUserId === unblockedByUserId)?.id;
      const patch = (list: ConversationListItem[]) =>
        list.map((c) => {
          if (c.type !== 'direct') return c;
          const match =
            (!!conversationId && c.id === conversationId) ||
            (!!unblockedByUserId && c.otherUserId === unblockedByUserId);
          if (!match) return c;
          return { ...c, directBlockStatus: 'none' as const };
        });
      this.activeConversations.update(patch);
      this.archivedConversations.update(patch);
      if (cid) this.mergeConversationRowFromGet(cid);
      return;
    }
    const { blockedByUserId, conversationId } = ev;
    if (!blockedByUserId && !conversationId) return;
    const allBefore = [...this.activeConversations(), ...this.archivedConversations()];
    const cid =
      conversationId ??
      allBefore.find((c) => c.type === 'direct' && c.otherUserId === blockedByUserId)?.id;
    const patch = (list: ConversationListItem[]) =>
      list.map((c) => {
        if (c.type !== 'direct') return c;
        const match =
          (!!conversationId && c.id === conversationId) ||
          (!!blockedByUserId && c.otherUserId === blockedByUserId);
        if (!match) return c;
        return { ...c, directBlockStatus: 'blocked_by_them' as const, avatarUrl: null };
      });
    this.activeConversations.update(patch);
    this.archivedConversations.update(patch);
    if (cid) this.mergeConversationRowFromGet(cid);
  }

  private mergeConversationRowFromGet(conversationId: string): void {
    defer(() => this.chatSocket.getConversation(conversationId))
      .pipe(
        retry({
          count: 4,
          delay: (_err, n) => timer(Math.min(8000, 300 * n * n)),
        }),
      )
      .subscribe({
        next: (raw) => {
          const convo = raw as Record<string, unknown>;
          const parts = convo['participants'] as
            | Array<{ userId?: string; user?: { avatarUrl?: string | null } }>
            | undefined;
          const dbs = parseDirectBlockStatus(convo['directBlockStatus']) ?? undefined;
          const me = this.currentUserId();
          const partner = parts?.find((p) => p.userId && p.userId !== me);
          const avatar = partner?.user?.avatarUrl;
          const rowPatch = (c: ConversationListItem) => {
            if (c.id !== conversationId) return c;
            return {
              ...c,
              directBlockStatus: dbs ?? c.directBlockStatus ?? 'none',
              avatarUrl: typeof avatar === 'string' ? avatar : c.avatarUrl,
            };
          };
          this.activeConversations.update((list) => list.map(rowPatch));
          this.archivedConversations.update((list) => list.map(rowPatch));
        },
        error: () => {},
      });
  }

  private onIncomingMessage(msg: IncomingChatMessage): void {
    if (this.alreadyProcessedIncomingMessage(msg.id)) return;
    const myId = this.currentUserId();
    const openedConversationId = this.openedConversationId();

    const apply = (
      list: ConversationListItem[],
    ): { next: ConversationListItem[]; changed: boolean; item?: ConversationListItem } => {
      const idx = list.findIndex((c) => c.id === msg.conversationId);
      if (idx < 0) return { next: list, changed: false };

      const item = list[idx];
      const isFromMe = myId != null && msg.senderId === myId;

      const myReadSeq = item.myLastReadSeq;
      const msgAfterMyReadSeq = myReadSeq == null || msg.seq > myReadSeq;

      const nextUnreadCount = (() => {
        if (item.type === 'self') return 0;
        if (isFromMe) return item.unreadCount;
        if (openedConversationId === msg.conversationId) return item.unreadCount;
        if (myId == null) return item.unreadCount;
        return msgAfterMyReadSeq ? item.unreadCount + 1 : item.unreadCount;
      })();

      const next = list.map((c) => {
        if (c.id !== msg.conversationId) return c;
        return {
          ...c,
          lastMessage: {
            id: msg.id,
            content: msg.content,
            createdAt: msg.createdAt,
            senderId: msg.senderId,
            ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
          },
          updatedAt: msg.createdAt,
          unreadCount: nextUnreadCount,
        };
      });

      return { next: this.sortConversations(next), changed: true, item };
    };

    const beforeActive = this.activeConversations();
    const beforeArchived = this.archivedConversations();
    const resA = apply(beforeActive);
    const resB = apply(beforeArchived);

    let played = false;
    if (resA.changed) {
      this.activeConversations.set(resA.next);
      const item = resA.item!;
      const nextUnread = resA.next.find((c) => c.id === msg.conversationId)!.unreadCount;
      const shouldPlaySound =
        !this.conversationMute.isMuted(msg.conversationId) &&
        item.type !== 'self' &&
        myId != null &&
        msg.senderId !== myId &&
        nextUnread > (item.unreadCount || 0);
      if (shouldPlaySound) {
        this.incomingSound.play();
        played = true;
      }
    }
    if (resB.changed) {
      this.archivedConversations.set(resB.next);
      if (!played) {
        const item = resB.item!;
        const nextUnread = resB.next.find((c) => c.id === msg.conversationId)!.unreadCount;
        const shouldPlaySound =
          !this.conversationMute.isMuted(msg.conversationId) &&
          item.type !== 'self' &&
          myId != null &&
          msg.senderId !== myId &&
          nextUnread > (item.unreadCount || 0);
        if (shouldPlaySound) this.incomingSound.play();
      }
    }
    if (resA.changed || resB.changed) {
      this.syncBrowserTabIndicatorWithList(this.conversations());
      return;
    }
    this.fetchConversationRowIfMissing(msg.conversationId);
  }

  private alreadyProcessedIncomingMessage(messageId: string): boolean {
    if (!messageId) return false;
    if (this.processedIncomingMessageIds.has(messageId)) return true;
    this.processedIncomingMessageIds.add(messageId);
    this.processedIncomingMessageQueue.push(messageId);
    if (this.processedIncomingMessageQueue.length > this.maxProcessedIncomingMessages) {
      const evicted = this.processedIncomingMessageQueue.shift();
      if (evicted) this.processedIncomingMessageIds.delete(evicted);
    }
    return false;
  }

  private fetchConversationRowIfMissing(conversationId: string): void {
    if (!conversationId || this.pendingConversationRowFetch.has(conversationId)) return;
    const hasRow = (list: ConversationListItem[]) => list.some((c) => c.id === conversationId);
    if (hasRow(this.activeConversations()) || hasRow(this.archivedConversations())) return;
    this.pendingConversationRowFetch.add(conversationId);
    this.fetchConversationList$(false)
      .pipe(finalize(() => this.pendingConversationRowFetch.delete(conversationId)))
      .subscribe({
        next: (rows) => {
          const list = this.sortConversations(rows ?? []);
          const row = list.find((c) => c.id === conversationId);
          if (!row) {
            this.invalidatePullActiveSilently();
            return;
          }
          this.activeConversations.update((prev) => this.sortConversations([row, ...prev.filter((c) => c.id !== row.id)]));
          this.lastFetchAt.update((t) => ({ ...t, active: Date.now() }));
          this.syncBrowserTabIndicator();
          this.listReplaced$.next(this.activeConversations().map((c) => c.id));
        },
        error: () => {},
      });
  }

  private syncBrowserTabIndicatorWithList(list: ConversationListItem[]): void {
    if (typeof document === 'undefined') return;
    const totalUnread = this.getTabUnreadCount(list);
    if (!this.baseDocumentTitle) return;
    if (totalUnread <= 0) {
      document.title = this.baseDocumentTitle;
      return;
    }
    document.title = `(${totalUnread}) ${this.baseDocumentTitle}`;
  }

  private onMessageUpdated(payload: { conversationId: string; message: IncomingChatMessage }): void {
    const { conversationId, message } = payload;
    const patch = (list: ConversationListItem[]) => {
      const idx = list.findIndex((c) => c.id === conversationId);
      if (idx < 0) return list;
      const item = list[idx];
      if (item.lastMessage?.id !== message.id) return list;

      return list.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              lastMessage: {
                id: message.id,
                content: message.content,
                createdAt: message.createdAt,
                senderId: message.senderId,
                ...(message.attachments?.length ? { attachments: message.attachments } : {}),
              },
            }
          : c,
      );
    };
    this.activeConversations.update(patch);
    this.archivedConversations.update(patch);
  }

  private onMessageDeleted(payload: { conversationId: string; messageIds: string[] }): void {
    const { conversationId, messageIds } = payload;
    const hit = (list: ConversationListItem[]) =>
      list.some(
        (c) =>
          c.id === conversationId && !!c.lastMessage?.id && messageIds.includes(c.lastMessage.id),
      );
    if (hit(this.activeConversations()) || hit(this.archivedConversations())) {
      this.refresh();
    }
  }
}

