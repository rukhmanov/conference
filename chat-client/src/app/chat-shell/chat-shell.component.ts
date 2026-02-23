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
  IonSegment,
  IonSegmentButton,
  IonButton,
  IonIcon,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  createOutline,
  archiveOutline,
  personCircleOutline,
  refreshOutline,
} from 'ionicons/icons';
import { ChatApiService, ConversationListItem } from '../services/chat-api.service';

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
    IonSegment,
    IonSegmentButton,
    IonButton,
    IonIcon,
  ],
})
export class ChatShellComponent {
  private api = inject(ChatApiService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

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
    this.api.listConversations().subscribe({
      next: (rows) => this.conversations.set(rows ?? []),
      error: () => this.conversations.set([]),
      complete: () => {
        this.loading.set(false);
        (ev?.target as { complete?: () => void } | undefined)?.complete?.();
      },
    });
  }

  openChat(c: ConversationListItem) {
    this.router.navigate(['/tabs/chats', c.id]);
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
}
