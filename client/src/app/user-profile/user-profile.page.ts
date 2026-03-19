import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonHeader,
  IonToolbar,
  IonButtons,
  IonTitle,
  IonContent,
  IonAvatar,
  IonSpinner,
  IonButton,
  IonIcon,
  IonPopover,
  IonItem,
  IonLabel,
  IonSegment,
  IonSegmentButton,
  IonList,
  ToastController,
  AlertController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  chatbubbleOutline,
  callOutline,
  ellipsisHorizontalOutline,
  copyOutline,
  personAddOutline,
  personCircleOutline,
  chevronBackOutline,
} from 'ionicons/icons';
import { switchMap } from 'rxjs/operators';
import { of } from 'rxjs';
import { ChatApiService, type PublicUserProfile } from '../services/chat-api.service';
import { ChatSocketService } from '../services/chat-socket.service';
import { ProfileReturnConversationService } from '../services/profile-return-conversation.service';
import { formatChatLastSeen } from '../shared/format-last-seen';

@Component({
  selector: 'app-user-profile',
  standalone: true,
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonTitle,
    IonContent,
    IonAvatar,
    IonSpinner,
    IonButton,
    IonIcon,
    IonPopover,
    IonItem,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonList,
  ],
  templateUrl: './user-profile.page.html',
  styleUrls: ['./user-profile.page.scss'],
})
export class UserProfilePage implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = inject(ChatApiService);
  private chatSocket = inject(ChatSocketService);
  private profileReturn = inject(ProfileReturnConversationService);
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);

  readonly user = signal<PublicUserProfile | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly myUserId = signal<string | null>(null);
  readonly friendIdSet = signal<Set<string>>(new Set());
  readonly profileTab = signal<'posts' | 'groups'>('posts');

  readonly isSelf = computed(() => {
    const u = this.user();
    const me = this.myUserId();
    return !!(u && me && u.id === me);
  });

  readonly isFriend = computed(() => {
    const u = this.user();
    return u ? this.friendIdSet().has(u.id) : false;
  });

  readonly peerOnline = computed(() => {
    const u = this.user();
    return u ? this.chatSocket.onlineUserIds().has(u.id) : false;
  });

  readonly lastSeenEffective = computed(() => {
    const u = this.user();
    if (!u) return null;
    return this.chatSocket.lastSeenAtForUser(u.id) ?? u.lastSeenAt;
  });

  readonly statusText = computed(() => {
    const u = this.user();
    if (!u) return '';
    if (this.peerOnline()) return 'в сети';
    const iso = this.lastSeenEffective();
    if (iso) {
      const relative = formatChatLastSeen(iso);
      return relative ? `был(а) в сети ${relative}` : 'был(а) недавно';
    }
    return 'был(а) недавно';
  });

  constructor() {
    addIcons({
      chatbubbleOutline,
      callOutline,
      ellipsisHorizontalOutline,
      copyOutline,
      personAddOutline,
      personCircleOutline,
      chevronBackOutline,
    });
  }

  ngOnInit(): void {
    const token = localStorage.getItem('auth_token');
    if (token) this.chatSocket.connect(token);

    this.api.getMe().subscribe({
      next: (me) => this.myUserId.set(me?.id ?? null),
      error: () => this.myUserId.set(null),
    });

    this.api.listFriends().subscribe({
      next: (list) => this.friendIdSet.set(new Set(list.map((x) => x.id))),
      error: () => this.friendIdSet.set(new Set()),
    });

    const username = this.route.snapshot.paramMap.get('username');
    if (!username) {
      this.loading.set(false);
      this.error.set('Не указан пользователь');
      return;
    }

    this.api.getUserByUsername(username).subscribe({
      next: (u) => {
        this.user.set(u);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Пользователь не найден');
        this.loading.set(false);
      },
    });
  }

  async copyUsername(): Promise<void> {
    const u = this.user();
    if (!u?.username) return;
    const text = `@${u.username}`;
    try {
      await navigator.clipboard.writeText(text);
      const toast = await this.toastCtrl.create({ message: 'Ник скопирован', duration: 1400, color: 'success' });
      await toast.present();
    } catch {
      const toast = await this.toastCtrl.create({ message: 'Не удалось скопировать', duration: 1800, color: 'danger' });
      await toast.present();
    }
  }

  /**
   * Назад: в чат из стэша (открытие профиля из чата) или личка с пользователем.
   */
  goBack(): void {
    const id = this.profileReturn.peek();
    if (id) {
      const parent = this.route.parent;
      const nav =
        parent != null
          ? this.router.navigate([id], { relativeTo: parent })
          : this.router.navigateByUrl(`/chat/tabs/chats/${encodeURIComponent(id)}`);
      void nav.then((ok) => {
        if (ok) this.profileReturn.clear();
      });
      return;
    }
    const u = this.user();
    if (u?.id && !this.isSelf()) {
      this.chatSocket
        .whenReady()
        .pipe(switchMap(() => this.chatSocket.createDirectConversation(u.id)))
        .subscribe({
          next: (res) => {
            if (res?.id) this.navigateToConversation(res.id);
            else void this.router.navigate(['/chat/tabs/chats']);
          },
          error: () => void this.router.navigate(['/chat/tabs/chats']),
        });
      return;
    }
    void this.router.navigate(['/chat/tabs/chats']);
  }

  private navigateToConversation(conversationId: string): void {
    const parent = this.route.parent;
    if (parent) void this.router.navigate([conversationId], { relativeTo: parent });
    else void this.router.navigate(['/chat/tabs/chats', conversationId]);
  }

  async showLastSeenDetail(): Promise<void> {
    const iso = this.lastSeenEffective();
    if (!iso) {
      const toast = await this.toastCtrl.create({
        message: 'Точное время последнего визита недоступно',
        duration: 2000,
        color: 'medium',
      });
      await toast.present();
      return;
    }
    const d = new Date(iso);
    const abs = Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ru-RU');
    const alert = await this.alertCtrl.create({
      header: 'Был(а) в сети',
      message: abs,
      buttons: ['OK'],
    });
    await alert.present();
  }

  openChat(): void {
    const u = this.user();
    if (!u?.id) return;
    this.chatSocket
      .whenReady()
      .pipe(switchMap(() => this.chatSocket.createDirectConversation(u.id)))
      .subscribe({
        next: (res) => {
          if (res?.id) this.navigateToConversation(res.id);
        },
        error: async () => {
          const toast = await this.toastCtrl.create({ message: 'Не удалось открыть чат', duration: 2000, color: 'danger' });
          await toast.present();
        },
      });
  }

  startCall(): void {
    const u = this.user();
    if (!u?.id) return;
    this.chatSocket
      .whenReady()
      .pipe(
        switchMap(() => this.chatSocket.createDirectConversation(u.id)),
        switchMap((res) => (res?.id ? this.api.createRoomLink(res.id) : of(null))),
      )
      .subscribe({
        next: (r) => {
          if (r?.joinUrl) {
            window.location.href = r.joinUrl;
          }
        },
        error: async () => {
          const toast = await this.toastCtrl.create({
            message: 'Не удалось начать звонок',
            duration: 2000,
            color: 'danger',
          });
          await toast.present();
        },
      });
  }

  addFriend(): void {
    const u = this.user();
    if (!u?.id || this.isSelf()) return;
    this.api.requestFriend(u.id).subscribe({
      next: async () => {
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

  onTabChange(ev: CustomEvent): void {
    const v = (ev as { detail?: { value?: string } }).detail?.value;
    if (v === 'groups' || v === 'posts') {
      this.profileTab.set(v);
    }
  }
}
