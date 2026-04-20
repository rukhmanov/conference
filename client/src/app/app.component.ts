import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular/standalone';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { CurrentUserService } from './auth/current-user.service';
import { CHAT_TAB_SYNC_STORAGE_KEY, ChatSocketService } from './services/chat-socket.service';
import { PushRegistrationService } from './services/push-registration.service';
import { AppIconBadgeService } from './services/app-icon-badge.service';
import { ConversationListRefreshService } from './services/conversation-list-refresh.service';
import { ConversationListStoreService } from './services/conversation-list-store.service';
import { ChatRuntimeNotificationService } from './services/chat-runtime-notification.service';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: 'app.component.html',
  imports: [IonApp, IonRouterOutlet],
})
export class AppComponent implements OnInit, OnDestroy {
  private currentUser = inject(CurrentUserService);
  private chatSocket = inject(ChatSocketService);
  private push = inject(PushRegistrationService);
  private iconBadge = inject(AppIconBadgeService);
  private convListRefresh = inject(ConversationListRefreshService);
  private conversationListStore = inject(ConversationListStoreService);
  private runtimeNotifications = inject(ChatRuntimeNotificationService);

  private readonly onStorageTabSync = (e: StorageEvent): void => {
    if (e.key !== CHAT_TAB_SYNC_STORAGE_KEY || e.newValue == null) return;
    if (!localStorage.getItem('auth_token')) return;
    this.convListRefresh.invalidate();
  };

  ngOnInit(): void {
    this.runtimeNotifications.init();
    this.conversationListStore.bootstrapActiveIfEmpty();
    const token = localStorage.getItem('auth_token');
    if (token) {
      this.chatSocket.connect(token);
      void this.push.tryRegister();
    }
    if (Capacitor.isNativePlatform()) {
      void App.addListener('resume', () => {
        void this.push.tryRegister();
        this.syncNativeIconBadgeFromServer();
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', this.onStorageTabSync);
    }
  }

  ngOnDestroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.onStorageTabSync);
    }
  }

  /** Когда открыт другой таб, shell чатов может быть размонтирован — подтянем unread с сервера. */
  private syncNativeIconBadgeFromServer(): void {
    if (!localStorage.getItem('auth_token')) return;
    this.chatSocket.listConversations().subscribe({
      next: (list) =>
        void this.iconBadge.syncFromConversationList(list ?? []),
      error: () => {},
    });
  }

  constructor() {
    this.currentUser.currentUser$.subscribe((u) => {
      if (u) {
        const token = localStorage.getItem('auth_token');
        if (token) {
          this.chatSocket.connect(token);
          void this.push.tryRegister();
        }
      }
    });
  }
}
