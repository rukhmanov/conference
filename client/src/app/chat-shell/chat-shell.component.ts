import { Component, inject, signal, computed, OnDestroy } from '@angular/core';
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
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
} from '@ionic/angular/standalone';
import { PopoverController, ToastController } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  archiveOutline,
  personCircleOutline,
  peopleOutline,
  refreshOutline,
  volumeMuteOutline,
  trashOutline,
  bookmarkOutline,
} from 'ionicons/icons';
import { ChatSocketService } from '../services/chat-socket.service';
import { ChatApiService, type ConversationListItem, type ApiUser } from '../services/chat-api.service';
import { ChatContextMenuComponent, type ChatContextAction } from '../shared/chat-context-menu/chat-context-menu.component';
import type { IncomingChatMessage } from '../services/chat-socket.service';

@Component({
  selector: 'app-chat-shell',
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
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
  ],
})
export class ChatShellComponent implements OnDestroy {
  private chatSocket = inject(ChatSocketService);
  private api = inject(ChatApiService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private popoverCtrl = inject(PopoverController);
  private toastCtrl = inject(ToastController);
  private destroy$ = new Subject<void>();

  private currentUserId: string | null = null;
  private joinedConversationIds = new Set<string>();

  conversations = signal<ConversationListItem[]>([]);

  createGroupOpen = signal(false);
  createGroupName = signal('');
  createGroupFriends = signal<ApiUser[]>([]);
  createGroupSelectedIds = signal<Set<string>>(new Set());
  createGroupCreating = signal(false);
  searchQuery = signal('');
  loading = signal(false);

  // On mobile, when we have conversationId we show only chat panel
  conversationId = signal<string | null>(null);
  hasChatOpen = computed(() => !!this.conversationId());

  filteredConversations = computed(() => {
    const list = this.conversations();
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.title.toLowerCase().includes(q));
  });

  constructor() {
    addIcons({
      peopleOutline,
      archiveOutline,
      personCircleOutline,
      refreshOutline,
      volumeMuteOutline,
      trashOutline,
      bookmarkOutline,
    });
    this.refresh();

    // Чтобы корректно считать "не прочитано мной" для входящих сообщений.
    this.api.getMe().subscribe({
      next: (me) => this.currentUserId = me?.id ?? null,
      error: () => (this.currentUserId = null),
    });

    this.chatSocket.message$.pipe(takeUntil(this.destroy$)).subscribe((msg) => this.onIncomingMessage(msg));
    this.chatSocket.messageUpdated$
      .pipe(takeUntil(this.destroy$))
      .subscribe(({ conversationId, message }) => this.onMessageUpdated({ conversationId, message }));
    this.chatSocket.messageDeleted$
      .pipe(takeUntil(this.destroy$))
      .subscribe(({ conversationId, messageIds }) => this.onMessageDeleted({ conversationId, messageIds }));

    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.updateConversationId());
    this.updateConversationId();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    // Освобождаем комнаты, на которые подписывался chat-shell.
    for (const id of this.joinedConversationIds) this.chatSocket.leaveConversation(id);
    this.joinedConversationIds.clear();
  }

  private updateConversationId() {
    const id = this.route.snapshot.firstChild?.paramMap.get('conversationId') ?? null;
    this.conversationId.set(id);
    if (id) {
      this.conversations.update((list) =>
        list.map((c) => {
          if (c.id !== id) return c;
          return c.unreadCount === 0 ? c : { ...c, unreadCount: 0 };
        }),
      );
    }
  }

  refresh(ev?: CustomEvent) {
    this.loading.set(true);
    this.chatSocket.listConversations().subscribe({
      next: (rows) => {
        const list = rows ?? [];
        this.conversations.set(list);
        const id = this.conversationId();
        if (id) {
          this.conversations.update((list) =>
            list.map((c) => {
              if (c.id !== id) return c;
              return c.unreadCount === 0 ? c : { ...c, unreadCount: 0 };
            }),
          );
        }
        this.syncJoinedConversationRooms(list);
      },
      error: () => {
        this.conversations.set([]);
        this.syncJoinedConversationRooms([]);
      },
      complete: () => {
        this.loading.set(false);
        (ev?.target as { complete?: () => void } | undefined)?.complete?.();
      },
    });
  }

  private syncJoinedConversationRooms(conversations: ConversationListItem[]): void {
    const next = new Set(conversations.map((c) => c.id));

    for (const id of next) {
      if (this.joinedConversationIds.has(id)) continue;
      this.chatSocket.joinConversation(id);
    }

    for (const id of this.joinedConversationIds) {
      if (next.has(id)) continue;
      this.chatSocket.leaveConversation(id);
    }

    this.joinedConversationIds = next;
  }

  formatUnreadCount(n: number): string {
    if (n <= 0) return '';
    if (n > 99) return '99+';
    return String(n);
  }

  private sortConversations(list: ConversationListItem[]): ConversationListItem[] {
    return list.slice().sort((a, b) => {
      if (a.type === 'self') return -1;
      if (b.type === 'self') return 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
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
        if (isViewing) return 0;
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
          },
          updatedAt: msg.createdAt,
          unreadCount: nextUnreadCount,
        };
      });

      return this.sortConversations(next);
    });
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
      componentProps: { conversation: c },
      event: ev,
    });
    await popover.present();
    const { data } = await popover.onDidDismiss<ChatContextAction>();
    if (data) this.handleContextAction(c, data);
  }

  private handleContextAction(c: ConversationListItem, action: ChatContextAction) {
    switch (action) {
      case 'mute':
        this.showToast(c.title, 'Звук уведомлений (в разработке)');
        break;
      case 'archive':
        this.showToast(c.title, 'В архив (в разработке)');
        break;
      case 'delete':
        this.showToast(c.title, 'Удаление (в разработке)');
        break;
    }
  }

  async archiveChat(c: ConversationListItem, sliding?: IonItemSliding) {
    sliding?.closeOpened();
    this.showToast(c.title, 'В архив (в разработке)');
  }

  async deleteChat(c: ConversationListItem, sliding?: IonItemSliding) {
    sliding?.closeOpened();
    this.showToast(c.title, 'Удаление (в разработке)');
  }

  async toggleMute(c: ConversationListItem, sliding?: IonItemSliding) {
    sliding?.closeOpened();
    this.showToast(c.title, 'Звук уведомлений (в разработке)');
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
    this.api.listFriends().subscribe({
      next: (list) => this.createGroupFriends.set(list ?? []),
      error: () => this.createGroupFriends.set([]),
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
