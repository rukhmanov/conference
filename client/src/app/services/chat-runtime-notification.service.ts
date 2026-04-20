import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ToastController } from '@ionic/angular';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChatApiService } from './chat-api.service';
import { ChatSocketService, type IncomingChatMessage } from './chat-socket.service';
import { ConversationListStoreService } from './conversation-list-store.service';

@Injectable({ providedIn: 'root' })
export class ChatRuntimeNotificationService {
  private readonly chatSocket = inject(ChatSocketService);
  private readonly listStore = inject(ConversationListStoreService);
  private readonly api = inject(ChatApiService);
  private readonly router = inject(Router);
  private readonly toastController = inject(ToastController);

  private initialized = false;
  private myUserId: string | null = null;
  private readonly shownMessageIds = new Set<string>();
  private readonly shownQueue: string[] = [];
  private readonly maxShown = 200;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.api.getMe().pipe(takeUntilDestroyed()).subscribe({
      next: (me) => {
        this.myUserId = me?.id ?? null;
      },
      error: () => {
        this.myUserId = null;
      },
    });
    this.chatSocket.message$.pipe(takeUntilDestroyed()).subscribe((msg) => {
      void this.notifyIfNeeded(msg);
    });
  }

  private async notifyIfNeeded(msg: IncomingChatMessage): Promise<void> {
    if (!msg?.id || this.wasShown(msg.id)) return;
    if (this.myUserId != null && msg.senderId === this.myUserId) return;
    if (this.listStore.openedConversationId() === msg.conversationId) return;
    await this.presentToast(msg);
    this.presentSystemNotification(msg);
  }

  private async presentToast(msg: IncomingChatMessage): Promise<void> {
    const title = this.resolveConversationTitle(msg.conversationId);
    const toast = await this.toastController.create({
      header: title,
      message: this.buildPreview(msg),
      duration: 4200,
      position: 'top',
      buttons: [
        {
          text: 'Open',
          role: 'info',
          handler: () => {
            void this.router.navigate(['/chat/tabs/chats', msg.conversationId], {
              queryParams: { messageId: msg.id },
            });
          },
        },
      ],
    });
    await toast.present();
  }

  private presentSystemNotification(msg: IncomingChatMessage): void {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'default') {
      void Notification.requestPermission().then((permission) => {
        if (permission === 'granted') {
          this.showSystemNotification(msg);
        }
      });
      return;
    }
    if (Notification.permission !== 'granted') return;
    this.showSystemNotification(msg);
  }

  private showSystemNotification(msg: IncomingChatMessage): void {
    const title = this.resolveConversationTitle(msg.conversationId);
    const notification = new Notification(title, {
      body: this.buildPreview(msg),
      tag: `chat:${msg.id}`,
    });
    notification.onclick = () => {
      window.focus();
      void this.router.navigate(['/chat/tabs/chats', msg.conversationId], {
        queryParams: { messageId: msg.id },
      });
      notification.close();
    };
  }

  private resolveConversationTitle(conversationId: string): string {
    const row = [...this.listStore.activeConversations(), ...this.listStore.archivedConversations()].find(
      (c) => c.id === conversationId,
    );
    return row?.title?.trim() || 'New message';
  }

  private buildPreview(msg: IncomingChatMessage): string {
    const content = (msg.content ?? '').trim();
    if (content) return content;
    if (msg.attachments?.length) return 'Attachment';
    return 'New message';
  }

  private wasShown(messageId: string): boolean {
    if (this.shownMessageIds.has(messageId)) return true;
    this.shownMessageIds.add(messageId);
    this.shownQueue.push(messageId);
    if (this.shownQueue.length > this.maxShown) {
      const evicted = this.shownQueue.shift();
      if (evicted) this.shownMessageIds.delete(evicted);
    }
    return false;
  }
}
