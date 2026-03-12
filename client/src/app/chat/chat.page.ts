import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, ViewChild, ElementRef, OnDestroy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonIcon,
  IonItem,
  IonLabel,
  IonPopover,
  IonSpinner,
  AlertController,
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
  personCircleOutline,
  peopleOutline,
} from 'ionicons/icons';
import { ChatApiService } from '../services/chat-api.service';
import { ChatSocketService } from '../services/chat-socket.service';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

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
    IonItem,
    IonLabel,
    IonPopover,
    IonSpinner,
  ],
})
export class ChatPage implements OnDestroy {
  @ViewChild('scrollContainer') private scrollContainerRef?: ElementRef<HTMLElement>;
  @ViewChild('addFriendPopover') private addFriendPopover?: IonPopover;

  private api = inject(ChatApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private alertCtrl = inject(AlertController);
  private toastCtrl = inject(ToastController);
  private chatSocket = inject(ChatSocketService);
  private destroy$ = new Subject<void>();

  conversationId = signal<string>('');
  /** Имя группы (только для group). Для direct — null. */
  groupName = signal<string | null>(null);
  /** ID группы (только для group). Для навигации на страницу группы. */
  groupId = signal<string | null>(null);
  /** Для группового чата — участники (senderId → displayName, username, avatarUrl). */
  conversationType = signal<'direct' | 'group' | 'self'>('direct');
  participantsMap = signal<Map<string, { displayName: string; username?: string | null; avatarUrl?: string | null }>>(new Map());
  /** userId → lastReadAt (ISO string), для определения прочитанности сообщений */
  participantsWithReadAt = signal<Map<string, string | null>>(new Map());
  loading = signal(false);
  sending = signal(false);
  draft = signal('');
  currentUserId = signal<string | null>(null);
  /** Идентификаторы пользователей, которые сейчас печашут (для отображения «печатает…») */
  typingUserIds = signal<Set<string>>(new Set());

  messages = signal<ChatMessage[]>([]);

  canSend = computed(() => !!this.draft().trim() && !this.sending());

  /** ID собеседника в личном чате (для «Добавить в друзья»). */
  chatPartnerId = computed(() => {
    if (this.conversationType() !== 'direct') return null;
    const cur = this.currentUserId();
    const map = this.participantsMap();
    const other = [...map.keys()].find((uid) => uid !== cur);
    return other ?? null;
  });

  /** ID друзей (для отображения «Удалить из друзей» вместо «Добавить»). */
  friendIds = signal<Set<string>>(new Set());

  /** Собеседник уже в друзьях. */
  isPartnerFriend = computed(() => {
    const partner = this.chatPartnerId();
    const ids = this.friendIds();
    return partner ? ids.has(partner) : false;
  });

  /** Заголовок чата: для группы — имя группы, для диалога — имя собеседника, для избранного — Избранное. */
  title = computed(() => {
    const type = this.conversationType();
    if (type === 'self') return 'Избранное';
    if (type === 'group') return this.groupName() ?? 'Группа';
    const cur = this.currentUserId();
    const map = this.participantsMap();
    const other = [...map.entries()].find(([userId]) => userId !== cur);
    return other?.[1]?.displayName ?? 'Чат';
  });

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
      personCircleOutline,
      peopleOutline,
    });
    const id = this.route.snapshot.paramMap.get('conversationId') ?? '';
    this.conversationId.set(id);
    this.api.getMe().subscribe({
      next: (u) => this.currentUserId.set(u?.id ?? null),
      error: () => {},
    });
    this.load();

    const token = localStorage.getItem('auth_token');
    if (token) this.chatSocket.connect(token);

    this.chatSocket.message$.pipe(takeUntil(this.destroy$)).subscribe((msg) => {
      if (msg.conversationId !== this.conversationId()) return;
      this.messages.update((list) => [...list, msg]);
    });

    this.chatSocket.typing$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, userId, isTyping }) => {
      if (conversationId !== this.conversationId()) return;
      this.typingUserIds.update((set) => {
        const next = new Set(set);
        if (isTyping) next.add(userId);
        else next.delete(userId);
        return next;
      });
    });

    this.chatSocket.readStatus$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, userId, lastReadAt }) => {
      if (conversationId !== this.conversationId()) return;
      this.participantsWithReadAt.update((map) => {
        const next = new Map(map);
        next.set(userId, lastReadAt);
        return next;
      });
    });

    effect(() => {
      this.messages();
      setTimeout(() => this.scrollToBottom(), 0);
    });
  }

  private scrollToBottom(): void {
    const el = this.scrollContainerRef?.nativeElement;
    if (el) el.scrollTop = el.scrollHeight;
  }

  ngOnDestroy(): void {
    const id = this.conversationId();
    if (id) this.chatSocket.leaveConversation(id);
    this.destroy$.next();
    this.destroy$.complete();
  }

  load() {
    const id = this.conversationId();
    if (!id) return;
    this.chatSocket.joinConversation(id);
    this.loading.set(true);
    this.chatSocket.getConversation(id).subscribe({
      next: (c: any) => {
        this.conversationType.set(c?.type === 'group' ? 'group' : c?.type === 'self' ? 'self' : 'direct');
        if (c?.type === 'group') {
          this.groupName.set(c?.group?.name ?? null);
          this.groupId.set(c?.group?.id ?? null);
        } else {
          this.groupName.set(null);
          this.groupId.set(null);
        }
        const map = new Map<string, { displayName: string; username?: string | null; avatarUrl?: string | null }>();
        const readAtMap = new Map<string, string | null>();
        for (const p of c?.participants ?? []) {
          const u = p?.user;
          if (p?.userId) {
            readAtMap.set(p.userId, p?.lastReadAt != null ? new Date(p.lastReadAt).toISOString() : null);
            if (u) {
              map.set(p.userId, {
                displayName: u.displayName ?? p.userId,
                username: u.username ?? null,
                avatarUrl: u.avatarUrl ?? null,
              });
            }
          }
        }
        this.participantsMap.set(map);
        this.participantsWithReadAt.set(readAtMap);
        if (c?.type === 'direct') {
          this.api.listFriends().subscribe({
            next: (friends) =>
              this.friendIds.set(new Set((friends ?? []).map((f) => f.id))),
          });
        } else {
          this.friendIds.set(new Set());
        }
      },
      error: () => {},
    });
    this.chatSocket.listMessages(id, { limit: 50 }).subscribe({
      next: (rows) => this.messages.set((rows ?? []).slice().reverse()),
      error: () => this.messages.set([]),
      complete: () => {
        this.loading.set(false);
        this.chatSocket.markAsRead(id).subscribe({ error: () => {} });
      },
    });
  }

  isMyMessage(m: ChatMessage): boolean {
    return m.senderId === this.currentUserId();
  }

  /** Сообщение прочитано, если все получатели дочитали до него (lastReadAt >= createdAt). */
  isMessageRead(m: ChatMessage): boolean {
    if (!this.isMyMessage(m)) return false;
    const type = this.conversationType();
    if (type === 'self') return true; // В избранном все сообщения считаются прочитанными

    const cur = this.currentUserId();
    const readAtMap = this.participantsWithReadAt();
    const msgTime = new Date(m.createdAt).getTime();

    if (type === 'direct') {
      const recipient = [...readAtMap.keys()].find((uid) => uid !== cur);
      if (!recipient) return false;
      const lastRead = readAtMap.get(recipient);
      return lastRead != null && new Date(lastRead).getTime() >= msgTime;
    }

    // group: все участники кроме меня должны прочитать
    const others = [...readAtMap.keys()].filter((uid) => uid !== cur);
    if (others.length === 0) return false;
    return others.every((uid) => {
      const lastRead = readAtMap.get(uid);
      return lastRead != null && new Date(lastRead).getTime() >= msgTime;
    });
  }

  /** Имя отправителя для группового чата (displayName и @username). */
  senderLabel(senderId: string): string {
    const map = this.participantsMap();
    const p = map.get(senderId);
    if (!p) return senderId;
    return p.username ? `${p.displayName} @${p.username}` : p.displayName;
  }

  senderAvatar(senderId: string): string | null {
    return this.participantsMap().get(senderId)?.avatarUrl ?? null;
  }

  /** Текст индикатора «печатает» с именами пользователей. */
  typingLabel(): string {
    const ids = Array.from(this.typingUserIds());
    const names = ids
      .filter((uid) => uid !== this.currentUserId())
      .map((uid) => this.participantsMap().get(uid)?.displayName ?? uid)
      .filter(Boolean);
    if (names.length === 0) return 'Кто-то печатает...';
    if (names.length === 1) return `${names[0]} печатает...`;
    if (names.length === 2) return `${names[0]} и ${names[1]} печатают...`;
    return `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]} печатают...`;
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

  /** Отправка индикатора «печатает» с задержкой (чтобы не спамить). */
  private typingTimeout: ReturnType<typeof setTimeout> | null = null;
  onDraftInput(): void {
    const id = this.conversationId();
    if (!id) return;
    this.chatSocket.sendTyping(id, true);
    if (this.typingTimeout) clearTimeout(this.typingTimeout);
    this.typingTimeout = setTimeout(() => {
      this.chatSocket.sendTyping(id, false);
      this.typingTimeout = null;
    }, 2000);
  }

  async send() {
    const id = this.conversationId();
    const text = this.draft().trim();
    if (!id || !text || this.sending()) return;
    if (this.typingTimeout) {
      clearTimeout(this.typingTimeout);
      this.typingTimeout = null;
    }
    this.chatSocket.sendTyping(id, false);
    this.sending.set(true);
    this.chatSocket.sendMessage(id, text).subscribe({
      next: (m) => {
        this.draft.set('');
        this.messages.update((list) => {
          if (list.some((msg) => msg.id === m.id)) return list;
          return [...list, m];
        });
      },
      error: async (e) => {
        const msg = (e as Error)?.message || (e as { error?: { message?: string } })?.error?.message || 'Не удалось отправить сообщение';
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
    this.router.navigate(['/chat/tabs/chats']);
  }

  openGroupInfo(groupId: string) {
    this.addFriendPopover?.dismiss();
    this.router.navigate(['/chat/tabs/groups', groupId]);
  }

  requestFriendFromChat(friendId: string) {
    this.api.requestFriend(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        const toast = await this.toastCtrl.create({
          message: 'Заявка отправлена',
          duration: 1600,
          color: 'success',
        });
        await toast.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось отправить заявку';
        const toast = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await toast.present();
      },
    });
  }

  async removeFriendFromChat(friendId: string) {
    const alert = await this.alertCtrl.create({
      header: 'Удалить из друзей?',
      message: `Вы уверены, что хотите удалить ${this.title()} из друзей?`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => this.doRemoveFriend(friendId),
        },
      ],
    });
    await alert.present();
  }

  private doRemoveFriend(friendId: string) {
    this.api.removeFriend(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        const toast = await this.toastCtrl.create({
          message: 'Удалено из друзей',
          duration: 1600,
          color: 'success',
        });
        await toast.present();
        this.friendIds.update((s) => {
          const next = new Set(s);
          next.delete(friendId);
          return next;
        });
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось удалить из друзей';
        const toast = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await toast.present();
      },
    });
  }
}
