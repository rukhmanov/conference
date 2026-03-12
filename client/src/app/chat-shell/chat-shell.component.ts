import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterOutlet, RouterLink, ActivatedRoute, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs';
import {
  IonContent,
  IonRefresher,
  IonRefresherContent,
  IonList,
  IonItem,
  IonLabel,
  IonAvatar,
  IonNote,
  IonSearchbar,
  IonButton,
  IonIcon,
  IonItemSliding,
  IonItemOptions,
  IonItemOption,
} from '@ionic/angular/standalone';
import { PopoverController, ToastController } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  createOutline,
  archiveOutline,
  personCircleOutline,
  refreshOutline,
  volumeMuteOutline,
  trashOutline,
  bookmarkOutline,
} from 'ionicons/icons';
import { ChatSocketService } from '../services/chat-socket.service';
import type { ConversationListItem } from '../services/chat-api.service';
import { ChatContextMenuComponent, type ChatContextAction } from '../shared/chat-context-menu/chat-context-menu.component';

@Component({
  selector: 'app-chat-shell',
  standalone: true,
  templateUrl: './chat-shell.component.html',
  styleUrls: ['./chat-shell.component.scss'],
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    IonContent,
    IonRefresher,
    IonRefresherContent,
    IonList,
    IonItem,
    IonLabel,
    IonAvatar,
    IonNote,
    IonSearchbar,
    IonButton,
    IonIcon,
    IonItemSliding,
    IonItemOptions,
    IonItemOption,
  ],
})
export class ChatShellComponent {
  private chatSocket = inject(ChatSocketService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private popoverCtrl = inject(PopoverController);
  private toastCtrl = inject(ToastController);

  conversations = signal<ConversationListItem[]>([]);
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
      createOutline,
      archiveOutline,
      personCircleOutline,
      refreshOutline,
      volumeMuteOutline,
      trashOutline,
      bookmarkOutline,
    });
    this.refresh();
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.updateConversationId());
    this.updateConversationId();
  }

  private updateConversationId() {
    const id = this.route.snapshot.firstChild?.paramMap.get('conversationId') ?? null;
    this.conversationId.set(id);
  }

  refresh(ev?: CustomEvent) {
    this.loading.set(true);
    this.chatSocket.listConversations().subscribe({
      next: (rows) => this.conversations.set(rows ?? []),
      error: () => this.conversations.set([]),
      complete: () => {
        this.loading.set(false);
        (ev?.target as { complete?: () => void } | undefined)?.complete?.();
      },
    });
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
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    }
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
}
