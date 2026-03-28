import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
  computed,
  effect,
  OnDestroy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterOutlet, ActivatedRoute, NavigationEnd } from '@angular/router';
import { defer, filter, Subject, timer, type Observable } from 'rxjs';
import { retry, takeUntil } from 'rxjs/operators';
import {
  IonContent,
  IonRefresher,
  IonRefresherContent,
  IonList,
  IonItem,
  IonLabel,
  IonAvatar,
  IonNote,
  IonBadge,
  IonSearchbar,
  IonButton,
  IonIcon,
  IonItemSliding,
  IonItemOptions,
  IonItemOption,
  IonModal,
  IonInput,
  IonCheckbox,
  IonSpinner,
  IonSkeletonText,
} from '@ionic/angular/standalone';
import { AlertController, PopoverController, ToastController } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  attachOutline,
  archiveOutline,
  bookmarkOutline,
  chevronDownOutline,
  imageOutline,
  micOutline,
  peopleOutline,
  personCircleOutline,
  refreshOutline,
  trashOutline,
  logOutOutline,
  videocamOutline,
  volumeMuteOutline,
  volumeHighOutline,
} from 'ionicons/icons';
import {
  ChatSocketService,
  type FriendshipChangedEvent,
  type IncomingChatMessage,
} from '../services/chat-socket.service';
import { ConversationListRefreshService } from '../services/conversation-list-refresh.service';
import { ChatApiService, type ConversationListItem, type ApiUser } from '../services/chat-api.service';
import { ChatConversationMuteService } from '../services/chat-conversation-mute.service';
import { ChatIncomingMessageSoundService } from '../services/chat-incoming-message-sound.service';
import { AppIconBadgeService } from '../services/app-icon-badge.service';
import { ChatContextMenuComponent, type ChatContextAction } from '../shared/chat-context-menu/chat-context-menu.component';
import {
  conversationListPreviewIcon,
  conversationListPreviewText,
} from '../shared/conversation-preview';
import {
  parseDirectBlockStatus,
  peerRestrictsViewerInDirect,
} from '../shared/direct-block-status';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

@Component({
  selector: 'app-chat-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './chat-shell.component.html',
  styleUrls: ['./chat-shell.component.scss'],
  imports: [
    CommonModule,
    RouterOutlet,
    IonContent,
    IonRefresher,
    IonRefresherContent,
    IonList,
    IonItem,
    IonLabel,
    IonAvatar,
    IonNote,
    IonBadge,
    IonSearchbar,
    IonButton,
    IonIcon,
    IonItemSliding,
    IonItemOptions,
    IonItemOption,
    IonModal,
    IonInput,
    IonCheckbox,
    IonSpinner,
    TgPageHeaderComponent,
    TgListSkeletonComponent,
  ],
})
export class ChatShellComponent implements OnDestroy {
  private chatSocket = inject(ChatSocketService);
  private api = inject(ChatApiService);
  private conversationMute = inject(ChatConversationMuteService);
  private incomingSound = inject(ChatIncomingMessageSoundService);
  private iconBadge = inject(AppIconBadgeService);
  private convListRefresh = inject(ConversationListRefreshService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private popoverCtrl = inject(PopoverController);
  private alertCtrl = inject(AlertController);
  private toastCtrl = inject(ToastController);
  private destroy$ = new Subject<void>();

  private currentUserId: string | null = null;

  /** Активные таймеры «истечения» индикатора печати (если не пришёл isTyping: false). */
  private typingExpiryTimers = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();
  /** Дебаунс загрузки имён участников для групп (по conversationId). */
  private participantNameFetchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private inFlightParticipantFetch = new Set<string>();

  private baseDocumentTitle = '';
  private readonly onVisibilityChange = () => this.syncBrowserTabIndicator();

  conversations = signal<ConversationListItem[]>([]);

  /**
   * Кто сейчас «печатает» в диалогах (ключ — id беседы из списка).
   * Не включаем текущего пользователя.
   */
  typingByConversation = signal<Map<string, Set<string>>>(new Map());

  /** Кэш displayName по userId (контакты + участники групп по запросу). */
  userDisplayNames = signal<Map<string, string>>(new Map());

  createGroupOpen = signal(false);
  createGroupName = signal('');
  createGroupFriends = signal<ApiUser[]>([]);
  createGroupFriendsLoading = signal(false);
  createGroupSelectedIds = signal<Set<string>>(new Set());
  createGroupCreating = signal(false);
  searchQuery = signal('');
  /** 'active' — обычные чаты; 'archived' — показываем только заархивированные. */
  archiveMode = signal<'active' | 'archived'>('active');
  loading = signal(false);

  /** Скелетон только при первой загрузке; при pull-to-refresh список уже есть — остаётся refresher. */
  readonly showChatListSkeleton = computed(() => this.loading() && this.conversations().length === 0);

  readonly showCreateGroupFriendsSkeleton = computed(
    () => this.createGroupFriendsLoading() && this.createGroupFriends().length === 0,
  );

  /** Активный диалог в URL (подсветка в списке слева). */
  conversationId = signal<string | null>(null);
  /** Открыт экран профиля `.../chats/user/:username` — правая колонка занята, conversationId в URL нет. */
  profileUsername = signal<string | null>(null);
  /** Правая панель: чат или профиль (список чатов на десктопе всегда виден). */
  showRightPanel = computed(() => !!this.conversationId() || !!this.profileUsername());

  filteredConversations = computed(() => {
    const list = this.conversations();
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.title.toLowerCase().includes(q));
  });

  /** Онлайн по сокету (личные чаты): собеседник с активным подключением к чату. */
  isDirectPeerOnline(c: ConversationListItem): boolean {
    if (c.type !== 'direct' || !c.otherUserId) return false;
    if (peerRestrictsViewerInDirect(c.directBlockStatus)) return false;
    return this.chatSocket.onlineUserIds().has(c.otherUserId);
  }

  constructor() {
    addIcons({
      attachOutline,
      peopleOutline,
      archiveOutline,
      personCircleOutline,
      refreshOutline,
      volumeMuteOutline,
      volumeHighOutline,
      trashOutline,
      logOutOutline,
      bookmarkOutline,
      chevronDownOutline,
      imageOutline,
      micOutline,
      videocamOutline,
    });

    // Title indicator for "new messages" in background tab.
    if (typeof document !== 'undefined') {
      this.baseDocumentTitle = document.title || '';
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.refresh();

    effect(() => {
      const list = this.conversations();
      void this.iconBadge.syncFromConversationList(list);
    });

    // Чтобы корректно считать "не прочитано мной" для входящих сообщений.
    this.api.getMe().subscribe({
      next: (me) => (this.currentUserId = me?.id ?? null),
      error: () => (this.currentUserId = null),
    });

    this.api.listFriends().subscribe({
      next: (list) => {
        this.userDisplayNames.update((m) => {
          const next = new Map(m);
          for (const u of list ?? []) {
            const name = u.displayName?.trim();
            if (name) next.set(u.id, name);
          }
          return next;
        });
      },
      error: () => {},
    });

    this.chatSocket.typing$.pipe(takeUntil(this.destroy$)).subscribe((p) => this.onTypingSocket(p));

    this.convListRefresh.listInvalidate$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.pullConversationsSilently();
    });

    this.chatSocket.friendshipChanged$.pipe(takeUntil(this.destroy$)).subscribe((ev) => {
      this.applyFriendshipChanged(ev);
    });

    this.chatSocket.message$.pipe(takeUntil(this.destroy$)).subscribe((msg) => this.onIncomingMessage(msg));
    this.chatSocket.messageUpdated$
      .pipe(takeUntil(this.destroy$))
      .subscribe(({ conversationId, message }) => this.onMessageUpdated({ conversationId, message }));
    this.chatSocket.messageDeleted$
      .pipe(takeUntil(this.destroy$))
      .subscribe(({ conversationId, messageIds }) => this.onMessageDeleted({ conversationId, messageIds }));
    this.chatSocket.readStatus$
      .pipe(takeUntil(this.destroy$))
      .subscribe(({ conversationId, userId, lastReadSeq, unreadCount }) => {
        // Текущий пользователь сдвинул read-cursor: обновляем строку списка без полного conversation:list.
        if (!this.currentUserId) return;
        if (userId !== this.currentUserId) return;
        if (!conversationId) return;

        const uc =
          typeof unreadCount === 'number' && Number.isFinite(unreadCount)
            ? Math.max(0, Math.floor(unreadCount))
            : undefined;

        this.conversations.update((list) => {
          const idx = list.findIndex((c) => c.id === conversationId);
          if (idx < 0) return list;
          return list.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  myLastReadSeq: lastReadSeq,
                  ...(uc !== undefined ? { unreadCount: c.type === 'self' ? 0 : uc } : {}),
                }
              : c,
          );
        });

        this.syncBrowserTabIndicator();
      });

    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.syncOutletChildParams());
    this.syncOutletChildParams();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    for (const inner of this.typingExpiryTimers.values()) {
      for (const t of inner.values()) clearTimeout(t);
    }
    this.typingExpiryTimers.clear();
    for (const t of this.participantNameFetchTimers.values()) clearTimeout(t);
    this.participantNameFetchTimers.clear();
    this.inFlightParticipantFetch.clear();
    // conversation:* не покидаем: маска живёт в ChatSocketService — иначе с других вкладок/разделов нет message/read-status.

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      if (this.baseDocumentTitle) document.title = this.baseDocumentTitle;
    }
  }

  /** Счётчик для заголовка вкладки: без «Избранного» и без приглушённых чатов. */
  private getTabUnreadCount(list = this.conversations()): number {
    const muted = this.conversationMute.mutedIds();
    return list.reduce(
      (acc, c) => (c.type === 'self' || muted.has(c.id) ? acc : acc + (c.unreadCount || 0)),
      0,
    );
  }

  isChatMuted(id: string): boolean {
    return this.conversationMute.isMuted(id);
  }

  private syncBrowserTabIndicator(): void {
    const totalUnread = this.getTabUnreadCount();
    if (!this.baseDocumentTitle) return;
    if (totalUnread <= 0) {
      document.title = this.baseDocumentTitle;
      return;
    }

    document.title = `(${totalUnread}) ${this.baseDocumentTitle}`;
  }

  private syncOutletChildParams() {
    // После смены вкладки (например groups → chats) в момент NavigationEnd или в ctor
    // firstChild иногда есть, а snapshot ещё не готов — без проверки падаем на paramMap.
    const pm = this.route.firstChild?.snapshot?.paramMap;
    if (!pm) {
      this.conversationId.set(null);
      this.profileUsername.set(null);
      return;
    }
    this.conversationId.set(pm.get('conversationId'));
    this.profileUsername.set(pm.get('username'));
  }

  refresh(ev?: CustomEvent) {
    this.loading.set(true);
    const archived = this.archiveMode() === 'archived';
    this.fetchConversationList$(archived).subscribe({
      next: (rows) => {
        const list = this.sortConversations(rows ?? []);
        this.conversations.set(list);
        this.pruneTypingToConversations(list.map((c) => c.id));
        this.syncBrowserTabIndicator();
        this.chatSocket.syncListConversationRooms(list.map((c) => c.id));
      },
      error: () => {
        this.chatSocket.syncListConversationRooms(this.conversations().map((c) => c.id));
      },
      complete: () => {
        this.loading.set(false);
        (ev?.target as { complete?: () => void } | undefined)?.complete?.();
      },
    });
  }

  /** Повтор при временных ошибках БД на сервере (ETIMEDOUT и т.п.). */
  private fetchConversationList$(archived: boolean): Observable<ConversationListItem[]> {
    return defer(() => this.chatSocket.listConversations({ archived })).pipe(
      retry({
        count: 5,
        delay: (_err, n) => timer(Math.min(10_000, 350 * n * n)),
      }),
    );
  }

  /** Перезагрузка списка без спиннера — при сдвиге read-cursor во время скролла в открытом чате. */
  private pullConversationsSilently(): void {
    const archived = this.archiveMode() === 'archived';
    this.fetchConversationList$(archived).subscribe({
      next: (rows) => {
        const list = this.sortConversations(rows ?? []);
        this.conversations.set(list);
        this.pruneTypingToConversations(list.map((c) => c.id));
        this.syncBrowserTabIndicator();
        this.chatSocket.syncListConversationRooms(list.map((c) => c.id));
      },
      error: () => {},
    });
  }

  /** Сразу после push с сокета — не ждать успешный conversation:list. */
  private applyFriendshipChanged(ev: FriendshipChangedEvent): void {
    if (ev.kind === 'unblocked') {
      const { unblockedByUserId, conversationId } = ev;
      if (!unblockedByUserId && !conversationId) return;
      this.conversations.update((list) =>
        list.map((c) => {
          if (c.type !== 'direct') return c;
          const match =
            (!!conversationId && c.id === conversationId) ||
            (!!unblockedByUserId && c.otherUserId === unblockedByUserId);
          if (!match) return c;
          return { ...c, directBlockStatus: 'none' };
        }),
      );
      const cid =
        conversationId ??
        this.conversations().find((c) => c.type === 'direct' && c.otherUserId === unblockedByUserId)?.id;
      if (cid) this.mergeConversationRowFromGet(cid);
      return;
    }
    const { blockedByUserId, conversationId } = ev;
    if (!blockedByUserId && !conversationId) return;
    this.conversations.update((list) =>
      list.map((c) => {
        if (c.type !== 'direct') return c;
        const match =
          (!!conversationId && c.id === conversationId) ||
          (!!blockedByUserId && c.otherUserId === blockedByUserId);
        if (!match) return c;
        return { ...c, directBlockStatus: 'blocked_by_them', avatarUrl: null };
      }),
    );
    const cid =
      conversationId ??
      this.conversations().find((c) => c.type === 'direct' && c.otherUserId === blockedByUserId)?.id;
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
        const me = this.currentUserId;
        const partner = parts?.find((p) => p.userId && p.userId !== me);
        const avatar = partner?.user?.avatarUrl;
        this.conversations.update((list) =>
          list.map((c) => {
            if (c.id !== conversationId) return c;
            return {
              ...c,
              directBlockStatus: dbs ?? c.directBlockStatus ?? 'none',
              avatarUrl: typeof avatar === 'string' ? avatar : c.avatarUrl,
            };
          }),
        );
      },
      error: () => {},
      });
  }

  formatUnreadCount(n: number): string {
    if (n <= 0) return '';
    if (n > 99) return '99+';
    return String(n);
  }

  private sortConversations(list: ConversationListItem[]): ConversationListItem[] {
    return list.slice().sort((a, b) => {
      // "Избранное" всегда в начале списка.
      const aIsFav = a.type === 'self';
      const bIsFav = b.type === 'self';
      if (aIsFav !== bIsFav) return aIsFav ? -1 : 1;

      const aTime = a.lastMessage?.createdAt ?? a.updatedAt;
      const bTime = b.lastMessage?.createdAt ?? b.updatedAt;
      return new Date(bTime).getTime() - new Date(aTime).getTime();
    });
  }

  private onIncomingMessage(msg: IncomingChatMessage): void {
    const openedId = this.conversationId();
    const myId = this.currentUserId;

    this.conversations.update((list) => {
      const idx = list.findIndex((c) => c.id === msg.conversationId);
      if (idx < 0) return list;

      const item = list[idx];
      const isViewing = openedId === msg.conversationId;
      const isFromMe = myId != null && msg.senderId === myId;

      const myReadSeq = item.myLastReadSeq;
      const msgAfterMyReadSeq = myReadSeq == null || msg.seq > myReadSeq;

      const nextUnreadCount = (() => {
        if (item.type === 'self') return 0;
        if (isFromMe) return item.unreadCount;
        if (myId == null) return item.unreadCount; // пока не знаем кто я — не трогаем unread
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

      const sorted = this.sortConversations(next);

      const shouldPlaySound =
        !this.conversationMute.isMuted(msg.conversationId) &&
        item.type !== 'self' &&
        !isFromMe &&
        myId != null &&
        nextUnreadCount > (item.unreadCount || 0);
      if (shouldPlaySound) this.incomingSound.play();

      // Update tab title when messages arrive in a background/hidden tab.
      this.syncBrowserTabIndicatorWithList(sorted);
      return sorted;
    });
  }

  private syncBrowserTabIndicatorWithList(list: ConversationListItem[]): void {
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
    this.conversations.update((list) => {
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
    });
  }

  private onMessageDeleted(payload: { conversationId: string; messageIds: string[] }): void {
    const { conversationId, messageIds } = payload;
    // Если удалили последнее сообщение — удобнее просто перезагрузить список.
    const shouldRefresh = this.conversations().some((c) => {
      if (c.id !== conversationId) return false;
      if (!c.lastMessage?.id) return false;
      return messageIds.includes(c.lastMessage.id);
    });
    if (shouldRefresh) this.refresh();
  }

  openChat(c: ConversationListItem) {
    this.router.navigate(['/chat/tabs/chats', c.id]);
  }

  onSearch(ev: Event) {
    this.searchQuery.set((ev as CustomEvent).detail?.value ?? '');
  }

  listPreviewText(last: ConversationListItem['lastMessage']) {
    return conversationListPreviewText(last, 'Нет сообщений');
  }

  listPreviewIcon(last: ConversationListItem['lastMessage']): string | null {
    return conversationListPreviewIcon(last);
  }

  /**
   * Текст превью в списке слева: кто печатает (личка и группы), либо null — показываем последнее сообщение.
   */
  listTypingPreview(c: ConversationListItem): string | null {
    if (c.type === 'self') return null;
    const my = this.currentUserId;
    if (!my) return null;
    const set = this.typingByConversation().get(c.id);
    if (!set?.size) return null;
    const typers = [...set].filter((uid) => uid !== my);
    if (!typers.length) return null;

    if (c.type === 'direct' && c.otherUserId) {
      if (!typers.includes(c.otherUserId)) return null;
      const title = c.title?.trim() || 'Собеседник';
      return `${title} печатает…`;
    }

    if (c.type === 'group') {
      const names = typers
        .map((uid) => this.userDisplayNames().get(uid))
        .filter((n): n is string => !!n?.trim());
      if (!names.length) {
        return typers.length === 1 ? 'Кто-то печатает…' : 'Несколько печатают…';
      }
      if (names.length === 1) return `${names[0]} печатает…`;
      if (names.length === 2) return `${names[0]} и ${names[1]} печатают…`;
      return `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]} печатают…`;
    }

    return null;
  }

  private pruneTypingToConversations(knownIds: string[]): void {
    const allowed = new Set(knownIds);
    this.typingByConversation.update((map) => {
      const next = new Map(map);
      for (const id of next.keys()) {
        if (!allowed.has(id)) next.delete(id);
      }
      return next;
    });
    for (const convId of [...this.typingExpiryTimers.keys()]) {
      if (allowed.has(convId)) continue;
      const inner = this.typingExpiryTimers.get(convId);
      if (inner) {
        for (const t of inner.values()) clearTimeout(t);
        this.typingExpiryTimers.delete(convId);
      }
    }
  }

  private onTypingSocket(payload: { conversationId: string; userId: string; isTyping: boolean }): void {
    const my = this.currentUserId;
    if (!my || payload.userId === my) return;
    const { conversationId, userId, isTyping } = payload;
    if (!conversationId || !userId) return;

    if (isTyping) {
      this.applyTypingUser(conversationId, userId, true);
      this.rescheduleTypingExpiry(conversationId, userId);
      const conv = this.conversations().find((x) => x.id === conversationId);
      if (conv?.type === 'group') this.scheduleEnsureParticipantNames(conversationId);
    } else {
      this.clearTypingExpiryTimer(conversationId, userId);
      this.applyTypingUser(conversationId, userId, false);
    }
  }

  private applyTypingUser(conversationId: string, userId: string, isTyping: boolean): void {
    this.typingByConversation.update((map) => {
      const next = new Map(map);
      const prev = next.get(conversationId);
      const set = new Set(prev);
      if (isTyping) set.add(userId);
      else set.delete(userId);
      if (set.size === 0) next.delete(conversationId);
      else next.set(conversationId, set);
      return next;
    });
  }

  private clearTypingExpiryTimer(conversationId: string, userId: string): void {
    const inner = this.typingExpiryTimers.get(conversationId);
    if (!inner) return;
    const t = inner.get(userId);
    if (t) clearTimeout(t);
    inner.delete(userId);
    if (inner.size === 0) this.typingExpiryTimers.delete(conversationId);
  }

  private rescheduleTypingExpiry(conversationId: string, userId: string): void {
    this.clearTypingExpiryTimer(conversationId, userId);
    let inner = this.typingExpiryTimers.get(conversationId);
    if (!inner) {
      inner = new Map();
      this.typingExpiryTimers.set(conversationId, inner);
    }
    const t = setTimeout(() => {
      this.clearTypingExpiryTimer(conversationId, userId);
      this.applyTypingUser(conversationId, userId, false);
    }, 5500);
    inner.set(userId, t);
  }

  private scheduleEnsureParticipantNames(conversationId: string): void {
    if (this.inFlightParticipantFetch.has(conversationId)) return;
    const prev = this.participantNameFetchTimers.get(conversationId);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this.participantNameFetchTimers.delete(conversationId);
      void this.fetchParticipantDisplayNames(conversationId);
    }, 200);
    this.participantNameFetchTimers.set(conversationId, t);
  }

  private fetchParticipantDisplayNames(conversationId: string): void {
    if (this.inFlightParticipantFetch.has(conversationId)) return;
    this.inFlightParticipantFetch.add(conversationId);
    this.chatSocket.getConversation(conversationId).subscribe({
      next: (raw: unknown) => {
        const c = raw as { participants?: { userId?: string; user?: { displayName?: string } }[] };
        const parts = c?.participants ?? [];
        this.userDisplayNames.update((m) => {
          const next = new Map(m);
          for (const p of parts) {
            const id = p?.userId;
            const name = p?.user?.displayName?.trim();
            if (id && name) next.set(id, name);
          }
          return next;
        });
      },
      error: () => this.inFlightParticipantFetch.delete(conversationId),
      complete: () => this.inFlightParticipantFetch.delete(conversationId),
    });
  }

  formatTime(createdAt: string | undefined) {
    if (!createdAt) return '';
    const d = new Date(createdAt);
    const now = new Date();
    // Пишем "Сегодня"/"Вчера" вместо времени/даты.
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOfThatDay = new Date(d);
    startOfThatDay.setHours(0, 0, 0, 0);
    const diffDays = Math.round((startOfThatDay.getTime() - startOfToday.getTime()) / (24 * 60 * 60 * 1000));
    if (diffDays === 0) return 'Сегодня';
    if (diffDays === -1) return 'Вчера';
    if (d.getFullYear() === now.getFullYear()) {
      return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
    }
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  async onContextMenu(ev: MouseEvent, c: ConversationListItem) {
    ev.preventDefault();
    if (c.type === 'self') return;
    const popover = await this.popoverCtrl.create({
      component: ChatContextMenuComponent,
      componentProps: { conversation: c, muted: this.conversationMute.isMuted(c.id) },
      event: ev,
    });
    await popover.present();
    const { data } = await popover.onDidDismiss<ChatContextAction>();
    if (data) this.handleContextAction(c, data);
  }

  private handleContextAction(c: ConversationListItem, action: ChatContextAction) {
    switch (action) {
      case 'mute': {
        const mutedNow = this.conversationMute.toggle(c.id);
        void this.showToast(c.title, mutedNow ? 'Уведомления выключены' : 'Уведомления включены');
        this.syncBrowserTabIndicator();
        break;
      }
      case 'archive':
        void this.archiveChat(c);
        break;
      case 'deleteChat':
        void this.confirmDeleteDirectChat(c);
        break;
      case 'leaveGroup':
        void this.confirmLeaveGroupFromList(c);
        break;
      case 'deleteGroup':
        void this.confirmDeleteGroupFromList(c);
        break;
    }
  }

  toggleArchiveView(): void {
    this.archiveMode.update((m) => (m === 'active' ? 'archived' : 'active'));
    this.refresh();
  }

  async archiveChat(c: ConversationListItem, sliding?: IonItemSliding) {
    sliding?.closeOpened();
    const nextArchived = c.myArchivedAt == null;
    this.chatSocket.setConversationArchived(c.id, nextArchived).subscribe({
      next: () => {
        const message = nextArchived ? 'Перемещено в архив' : 'Убрано из архива';
        void this.showToast(c.title, message);
        this.refresh();
      },
      error: async (e) => {
        const msg = (e as Error)?.message ?? 'Не удалось обновить архив';
        const t = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await t.present();
      },
    });
  }

  async confirmRemoveConversation(c: ConversationListItem, sliding?: IonItemSliding) {
    sliding?.closeOpened();
    if (c.type === 'group') {
      await this.confirmLeaveGroupFromList(c);
    } else {
      await this.confirmDeleteDirectChat(c);
    }
  }

  private async confirmDeleteDirectChat(c: ConversationListItem) {
    if (c.type !== 'direct') return;
    const alert = await this.alertCtrl.create({
      header: 'Удалить чат?',
      message: `Чат с «${c.title}» будет убран из списка. У собеседника переписка останется.`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => {
            this.api.removeSelfFromDirectConversation(c.id).subscribe({
              next: () => {
                this.refresh();
                if (this.conversationId() === c.id) {
                  void this.router.navigate(['/chat/tabs/chats']);
                }
                void this.toastCtrl
                  .create({ message: 'Чат удалён', duration: 1500, color: 'success' })
                  .then((t) => t.present());
              },
              error: async (e) => {
                const msg =
                  (e as { error?: { message?: string } })?.error?.message || 'Не удалось удалить чат';
                const t = await this.toastCtrl.create({ message: msg, color: 'danger', duration: 2000 });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  private async confirmLeaveGroupFromList(c: ConversationListItem) {
    if (c.type !== 'group' || !c.groupId || !this.currentUserId) return;
    const gId = c.groupId;
    const uid = this.currentUserId;
    const lastMember =
      (c.groupMemberCount ?? 0) <= 1;
    const alert = await this.alertCtrl.create({
      header: 'Покинуть группу?',
      message: lastMember
        ? 'Вы единственный участник: в группе больше никого нет. После выхода группа будет удалена вместе со всей перепиской.'
        : 'Вы перестанете видеть переписку этой группы.',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Покинуть',
          role: 'destructive',
          handler: () => {
            this.api.removeGroupMember(gId, uid).subscribe({
              next: (res) => {
                this.refresh();
                if (this.conversationId() === c.id) {
                  void this.router.navigate(['/chat/tabs/chats']);
                }
                const toastText =
                  res.groupDeleted === true
                    ? 'Группа удалена'
                    : 'Вы вышли из группы';
                void this.toastCtrl
                  .create({ message: toastText, duration: 1500, color: 'success' })
                  .then((t) => t.present());
              },
              error: async (e) => {
                const msg =
                  (e as { error?: { message?: string } })?.error?.message || 'Не удалось покинуть группу';
                const t = await this.toastCtrl.create({ message: msg, color: 'danger', duration: 2000 });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  async confirmDeleteGroupFromList(c: ConversationListItem, sliding?: IonItemSliding) {
    if (c.type !== 'group' || !c.groupId || c.myGroupRole !== 'admin') return;
    sliding?.closeOpened();
    const alert = await this.alertCtrl.create({
      header: 'Удалить группу?',
      message: `Группа «${c.title}» и вся переписка будут удалены для всех участников.`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => {
            this.api.deleteGroup(c.groupId!).subscribe({
              next: () => {
                this.refresh();
                if (this.conversationId() === c.id) {
                  void this.router.navigate(['/chat/tabs/chats']);
                }
                void this.toastCtrl
                  .create({ message: 'Группа удалена', duration: 1500, color: 'success' })
                  .then((t) => t.present());
              },
              error: async (e) => {
                const msg =
                  (e as { error?: { message?: string } })?.error?.message || 'Не удалось удалить группу';
                const t = await this.toastCtrl.create({ message: msg, color: 'danger', duration: 2000 });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  async toggleMute(c: ConversationListItem, sliding?: IonItemSliding) {
    sliding?.closeOpened();
    const mutedNow = this.conversationMute.toggle(c.id);
    void this.showToast(c.title, mutedNow ? 'Уведомления выключены' : 'Уведомления включены');
    this.syncBrowserTabIndicator();
  }

  private async showToast(title: string, message: string) {
    const t = await this.toastCtrl.create({
      message: `${title}: ${message}`,
      duration: 2000,
      position: 'bottom',
    });
    await t.present();
  }

  openCreateGroupModal() {
    this.createGroupOpen.set(true);
    this.createGroupName.set('');
    this.createGroupSelectedIds.set(new Set());
    this.createGroupFriends.set([]);
    this.createGroupFriendsLoading.set(true);
    this.api.listFriends().subscribe({
      next: (list) => {
        this.createGroupFriends.set(list ?? []);
        this.createGroupFriendsLoading.set(false);
      },
      error: () => {
        this.createGroupFriends.set([]);
        this.createGroupFriendsLoading.set(false);
      },
    });
  }

  closeCreateGroupModal() {
    this.createGroupOpen.set(false);
  }

  toggleCreateGroupMember(userId: string, checked: boolean) {
    const next = new Set(this.createGroupSelectedIds());
    if (checked) next.add(userId);
    else next.delete(userId);
    this.createGroupSelectedIds.set(next);
  }

  createGroup() {
    const name = this.createGroupName().trim();
    if (!name) return;
    const memberIds = Array.from(this.createGroupSelectedIds());
    this.createGroupCreating.set(true);
    this.api.createGroup({ name, memberIds }).subscribe({
      next: (res) => {
        this.createGroupName.set('');
        this.createGroupSelectedIds.set(new Set());
        this.closeCreateGroupModal();
        this.refresh();
        this.router.navigate(['/chat/tabs/chats', res.conversationId]);
        this.toastCtrl.create({ message: 'Группа создана', duration: 1600, color: 'success' }).then((t) => t.present());
      },
      error: async (e) => {
        this.createGroupCreating.set(false);
        const toast = await this.toastCtrl.create({
          message: (e?.error?.message as string) || 'Не удалось создать группу',
          duration: 2000,
          color: 'danger',
        });
        await toast.present();
      },
      complete: () => this.createGroupCreating.set(false),
    });
  }
}
