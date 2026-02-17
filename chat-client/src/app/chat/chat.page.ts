import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonIcon,
  IonSpinner,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  sendOutline,
  videocamOutline,
  searchOutline,
  ellipsisHorizontalOutline,
  attachOutline,
  micOutline,
  happyOutline,
  checkmarkDoneOutline,
} from 'ionicons/icons';
import { ChatApiService } from '../services/chat-api.service';

export interface ChatMessage {
  id: string;
  senderId: string;
  content: string;
  createdAt: string;
}

@Component({
  selector: 'app-chat',
  standalone: true,
  templateUrl: './chat.page.html',
  styleUrls: ['./chat.page.scss'],
  imports: [
    CommonModule,
    IonButtons,
    IonBackButton,
    IonButton,
    IonIcon,
    IonSpinner,
  ],
})
export class ChatPage {
  private api = inject(ChatApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);

  conversationId = signal<string>('');
  title = signal<string>('Чат');
  loading = signal(false);
  sending = signal(false);
  draft = signal('');
  currentUserId = signal<string | null>(null);

  messages = signal<ChatMessage[]>([]);

  canSend = computed(() => !!this.draft().trim() && !this.sending());

  constructor() {
    addIcons({
      sendOutline,
      videocamOutline,
      searchOutline,
      ellipsisHorizontalOutline,
      attachOutline,
      micOutline,
      happyOutline,
      checkmarkDoneOutline,
    });
    const id = this.route.snapshot.paramMap.get('conversationId') ?? '';
    this.conversationId.set(id);
    this.api.getMe().subscribe({
      next: (u) => this.currentUserId.set(u?.id ?? null),
      error: () => {},
    });
    this.load();
  }

  load() {
    const id = this.conversationId();
    if (!id) return;
    this.loading.set(true);
    this.api.getConversation(id).subscribe({
      next: (c: any) => {
        const t =
          c?.type === 'group'
            ? c?.group?.name ?? 'Группа'
            : c?.participants?.find((p: any) => p?.userId && p?.user && p.userId !== undefined)?.user?.displayName ??
              'Диалог';
        this.title.set(t || 'Чат');
      },
      error: () => {},
    });
    this.api.listMessages(id, { limit: 50 }).subscribe({
      next: (rows) => this.messages.set((rows ?? []).slice().reverse()),
      error: () => this.messages.set([]),
      complete: () => this.loading.set(false),
    });
  }

  isMyMessage(m: ChatMessage): boolean {
    return m.senderId === this.currentUserId();
  }

  formatTime(createdAt: string): string {
    return new Date(createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  formatDateSeparator(createdAt: string): string {
    const d = new Date(createdAt);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Сегодня';
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return 'Вчера';
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  async send() {
    const id = this.conversationId();
    const text = this.draft().trim();
    if (!id || !text || this.sending()) return;
    this.sending.set(true);
    this.api.sendMessage(id, text).subscribe({
      next: (m) => {
        this.draft.set('');
        this.messages.set([...this.messages(), m]);
      },
      error: async (e) => {
        const msg = e?.error?.message || 'Не удалось отправить сообщение';
        const toast = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await toast.present();
      },
      complete: () => this.sending.set(false),
    });
  }

  async startVideo() {
    const id = this.conversationId();
    if (!id) return;
    this.api.createRoomLink(id).subscribe({
      next: (r) => {
        if (r?.joinUrl) {
          window.location.href = r.joinUrl;
        }
      },
    });
  }

  back() {
    this.router.navigate(['/tabs/chats']);
  }
}
