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
import { filter, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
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
  IonListHeader,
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
import { ChatSocketService } from '../services/chat-socket.service';
import {
  ChatApiService,
  type ConversationListItem,
  type ApiUser,
  type GlobalMessageSearchHit,
} from '../services/chat-api.service';
import { ChatConversationMuteService } from '../services/chat-conversation-mute.service';
import { ConversationListStoreService } from '../services/conversation-list-store.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
import { ChatContextMenuComponent, type ChatContextAction } from '../shared/chat-context-menu/chat-context-menu.component';
import {
  conversationListPreviewIcon,
  conversationListPreviewText,
} from '../shared/conversation-preview';
import { peerRestrictsViewerInDirect } from '../shared/direct-block-status';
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
    IonListHeader,
    TgPageHeaderComponent,
    TgListSkeletonComponent,
  ],
})
export class ChatShellComponent implements OnDestroy {
  private chatSocket = inject(ChatSocketService);
  readonly listStore = inject(ConversationListStoreService);
  private contactsStore = inject(ContactsDataStoreService);
  private api = inject(ChatApiService);
  private conversationMute = inject(ChatConversationMuteService);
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
  /** Совпадения глобального поиска по тексту сообщений (все чаты пользователя). */
  globalMessageHits = signal<GlobalMessageSearchHit[]>([]);
  globalMessageLoading = signal(false);
  /** Чтобы не показывать «нет совпадений» до ответа сервера. */
  globalMessageSearchSettled = signal(false);
  private globalSearchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  /** Скелетон только при первой загрузке; при pull-to-refresh список уже есть — остаётся refresher. */
  readonly showChatListSkeleton = this.listStore.showChatListSkeleton;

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
    const list = this.listStore.conversations();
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

    this.listStore.ensureFreshOnShellEnter();

    // Для typing / выхода из группы.
    this.api.getMe().subscribe({
      next: (me) => (this.currentUserId = me?.id ?? null),
      error: () => (this.currentUserId = null),
    });

    effect(() => {
      const list = this.contactsStore.friends();
      this.userDisplayNames.update((m) => {
        const next = new Map(m);
        for (const u of list) {
          const name = u.displayName?.trim();
          if (name) next.set(u.id, name);
        }
        return next;
      });
    });

    this.chatSocket.typing$.pipe(takeUntil(this.destroy$)).subscribe((p) => this.onTypingSocket(p));

    this.listStore.listReplaced$.pipe(takeUntil(this.destroy$)).subscribe((ids) => {
      this.pruneTypingToConversations(ids);
    });

    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntil(this.destroy$),
      )
      .subscribe(() => this.syncOutletChildParams());
    this.syncOutletChildParams();
  }

  ngOnDestroy(): void {
    if (this.globalSearchDebounceTimer) {
      clearTimeout(this.globalSearchDebounceTimer);
      this.globalSearchDebounceTimer = null;
    }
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
    this.listStore.setOpenedConversationId(null);
  }

  isChatMuted(id: string): boolean {
    return this.conversationMute.isMuted(id);
  }

  private syncOutletChildParams() {
    // После смены вкладки (например groups → chats) в момент NavigationEnd или в ctor
    // firstChild иногда есть, а snapshot ещё не готов — без проверки падаем на paramMap.
    const pm = this.route.firstChild?.snapshot?.paramMap;
    if (!pm) {
      this.conversationId.set(null);
      this.profileUsername.set(null);
      this.listStore.setOpenedConversationId(null);
      return;
    }
    const cid = pm.get('conversationId');
    this.conversationId.set(cid);
    this.profileUsername.set(pm.get('username'));
    this.listStore.setOpenedConversationId(cid);
  }

  refresh(ev?: CustomEvent) {
    this.listStore.refresh(ev);
  }

  formatUnreadCount(n: number): string {
    if (n <= 0) return '';
    if (n > 99) return '99+';
    return String(n);
  }

  openChat(c: ConversationListItem) {
    this.router.navigate(['/chat/tabs/chats', c.id]);
  }

  conversationTitleForSearch(conversationId: string): string {
    const c = this.listStore.conversations().find((x) => x.id === conversationId);
    return c?.title?.trim() || 'Чат';
  }

  openGlobalSearchHit(hit: GlobalMessageSearchHit): void {
    this.router.navigate(['/chat/tabs/chats', hit.conversationId], {
      queryParams: { messageId: hit.id },
    });
  }

  onSearch(ev: Event) {
    const v = (ev as CustomEvent).detail?.value ?? '';
    this.searchQuery.set(v);
    this.scheduleGlobalMessageSearch(v);
  }

  private scheduleGlobalMessageSearch(raw: string): void {
    if (this.globalSearchDebounceTimer) {
      clearTimeout(this.globalSearchDebounceTimer);
      this.globalSearchDebounceTimer = null;
    }
    const q = raw.trim();
    if (q.length < 2) {
      this.globalMessageHits.set([]);
      this.globalMessageLoading.set(false);
      this.globalMessageSearchSettled.set(false);
      return;
    }
    this.globalSearchDebounceTimer = setTimeout(() => {
      this.globalSearchDebounceTimer = null;
      this.globalMessageSearchSettled.set(false);
      this.globalMessageLoading.set(true);
      this.api.searchMessagesGlobal(q, 25).subscribe({
        next: (rows) => this.globalMessageHits.set(rows),
        error: () => this.globalMessageHits.set([]),
        complete: () => {
          this.globalMessageLoading.set(false);
          this.globalMessageSearchSettled.set(true);
        },
      });
    }, 350);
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
      const conv = this.listStore.conversations().find((x) => x.id === conversationId);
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
        this.listStore.syncBrowserTabIndicatorFromMutedChange();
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
    this.listStore.setArchiveViewMode(this.listStore.archiveViewMode() === 'active' ? 'archived' : 'active');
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
    this.listStore.syncBrowserTabIndicatorFromMutedChange();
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
    const cached = this.contactsStore.friends();
    if (cached.length > 0) {
      this.createGroupFriends.set([...cached]);
      this.createGroupFriendsLoading.set(false);
      return;
    }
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
