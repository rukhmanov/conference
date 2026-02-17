import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonNote,
  IonList,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { sendOutline, videocamOutline } from 'ionicons/icons';
import { ChatApiService } from '../services/chat-api.service';

@Component({
  selector: 'app-chat',
  standalone: true,
  templateUrl: './chat.page.html',
  styleUrls: ['./chat.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonNote,
    IonFooter,
    IonInput,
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

  messages = signal<
    { id: string; senderId: string; content: string; createdAt: string }[]
  >([]);

  canSend = computed(() => !!this.draft().trim() && !this.sending());

  constructor() {
    addIcons({ sendOutline, videocamOutline });
    const id = this.route.snapshot.paramMap.get('conversationId') ?? '';
    this.conversationId.set(id);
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
    this.router.navigate(['/chats']);
  }
}

