import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonContent,
  IonAvatar,
  IonSkeletonText,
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
  PopoverController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  arrowUndoOutline,
  chatbubbleOutline,
  callOutline,
  checkmarkOutline,
  closeOutline,
  ellipsisHorizontalOutline,
  copyOutline,
  personAddOutline,
  personCircleOutline,
  banOutline,
  personRemoveOutline,
} from 'ionicons/icons';
import { switchMap, catchError, map } from 'rxjs/operators';
import { of } from 'rxjs';
import { ChatApiService, type FriendshipRelation, type PublicUserProfile } from '../services/chat-api.service';
import { ContactsRealtimeService } from '../services/contacts-realtime.service';
import { ChatSocketService } from '../services/chat-socket.service';
import { ConversationListRefreshService } from '../services/conversation-list-refresh.service';
import { ProfileReturnConversationService } from '../services/profile-return-conversation.service';
import { formatChatLastSeen } from '../shared/format-last-seen';
import { peerRestrictsViewerInDirect } from '../shared/direct-block-status';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

@Component({
  selector: 'app-user-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    CommonModule,
    TgPageHeaderComponent,
    IonContent,
    IonAvatar,
    IonSkeletonText,
    IonButton,
    IonIcon,
    IonPopover,
    IonItem,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonList,
    TgListSkeletonComponent,
  ],
  templateUrl: './user-profile.page.html',
  styleUrls: ['./user-profile.page.scss'],
})
export class UserProfilePage implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = inject(ChatApiService);
  private chatSocket = inject(ChatSocketService);
  private convListRefresh = inject(ConversationListRefreshService);
  private profileReturn = inject(ProfileReturnConversationService);
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  private popoverCtrl = inject(PopoverController);
  private contactsRt = inject(ContactsRealtimeService);
  private destroyRef = inject(DestroyRef);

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

  /**
   * Заявки / контакт с этим профилем: сначала `contacts:sync`, иначе ответ профиля по HTTP.
   */
  readonly friendshipRelation = computed((): FriendshipRelation => {
    const u = this.user();
    if (!u?.id) return 'none';
    const fromRt = this.contactsRt.relationWithPeer(u.id);
    if (fromRt !== undefined) return fromRt;
    return u.friendshipStatus ?? 'none';
  });

  readonly profileRestricted = computed(() => !!this.user()?.profileRestricted);

  readonly blockedByThem = computed(() => this.user()?.blockStatus === 'blocked_by_them');

  readonly iBlocked = computed(() => {
    const s = this.user()?.blockStatus;
    return s === 'i_blocked' || s === 'mutual_blocked';
  });

  /** Показать «Добавить в контакты» в меню «Ещё» — только без блокировки и без активной заявки. */
  readonly canShowAddFriendInMore = computed(() => {
    const u = this.user();
    if (!u || this.isSelf() || this.isFriend()) return false;
    if (this.friendshipRelation() !== 'none') return false;
    return (u.blockStatus ?? 'none') === 'none';
  });

  readonly canRevokeOutgoingFriendRequest = computed(() => {
    if (this.isSelf() || this.isFriend()) return false;
    if ((this.user()?.blockStatus ?? 'none') !== 'none') return false;
    return this.friendshipRelation() === 'pending_sent';
  });

  readonly canRespondToIncomingFriendRequest = computed(() => {
    if (this.isSelf() || this.isFriend()) return false;
    if ((this.user()?.blockStatus ?? 'none') !== 'none') return false;
    return this.friendshipRelation() === 'pending_received';
  });

  /** Меню «Ещё»: только чужой профиль (у себя пунктов нет). */
  readonly profileMoreMenuHasItems = computed(() => !this.isSelf());

  /** Личный чат и звонок недоступны, если пользователь вас заблокировал. */
  readonly canDirectInteract = computed(() => !this.isSelf() && !this.blockedByThem());

  readonly peerOnline = computed(() => {
    const u = this.user();
    if (!u || this.profileRestricted() || peerRestrictsViewerInDirect(u.blockStatus)) {
      return false;
    }
    return this.chatSocket.onlineUserIds().has(u.id);
  });

  readonly lastSeenEffective = computed(() => {
    const u = this.user();
    if (!u || this.profileRestricted() || peerRestrictsViewerInDirect(u.blockStatus)) {
      return null;
    }
    return this.chatSocket.lastSeenAtForUser(u.id) ?? u.lastSeenAt;
  });

  readonly statusText = computed(() => {
    const u = this.user();
    if (!u) return '';
    if ((u.blockStatus ?? 'none') === 'mutual_blocked') return 'заблокирован';
    if (this.profileRestricted()) return 'данные профиля ограничены';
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
      banOutline,
      personRemoveOutline,
      checkmarkOutline,
      closeOutline,
      arrowUndoOutline,
    });
  }

  ngOnInit(): void {
    this.contactsRt.contactsSync$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((p) => {
        const u = this.user();
        if (!u?.id || p.peerUserId !== u.id) return;
        if (p.relationWithPeer === 'accepted') this.refreshFriendsSet();
      });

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
    if (!this.canDirectInteract()) {
      void this.toastCtrl
        .create({
          message: 'Нельзя написать этому пользователю',
          duration: 2200,
          color: 'medium',
        })
        .then((t) => t.present());
      return;
    }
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
    if (!this.canDirectInteract()) {
      void this.toastCtrl
        .create({
          message: 'Звонок недоступен',
          duration: 2200,
          color: 'medium',
        })
        .then((t) => t.present());
      return;
    }
    const u = this.user();
    if (!u?.id) return;
    this.chatSocket
      .whenReady()
      .pipe(
        switchMap(() => this.chatSocket.createDirectConversation(u.id)),
        switchMap((res) => {
          if (!res?.id) return of(null);
          const conversationId = res.id;
          return this.api.createRoomLink(conversationId).pipe(
            map((r) => (r?.roomName ? { roomName: r.roomName, conversationId } : null)),
          );
        }),
      )
      .subscribe({
        next: (x) => {
          if (x?.roomName && x.conversationId) {
            void this.router.navigate(['/conference/room', x.roomName], {
              queryParams: { chat: x.conversationId },
            });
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

  private async dismissMorePopover(): Promise<void> {
    const top = await this.popoverCtrl.getTop();
    if (top) await top.dismiss();
  }

  private reloadProfile(): void {
    const username = this.route.snapshot.paramMap.get('username');
    if (!username) return;
    this.api.getUserByUsername(username).subscribe({
      next: (u) => this.user.set(u),
      error: () => {},
    });
  }

  private refreshFriendsSet(): void {
    this.api.listFriends().subscribe({
      next: (list) => this.friendIdSet.set(new Set((list ?? []).map((x) => x.id))),
      error: () => {},
    });
  }

  async confirmRemoveFriend(): Promise<void> {
    const u = this.user();
    if (!u?.id || this.isSelf() || !this.isFriend()) return;
    await this.dismissMorePopover();
    const alert = await this.alertCtrl.create({
      header: 'Удалить из друзей?',
      message: 'Пользователь останется в общих группах и чатах, но пропадёт из списка контактов.',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => {
            this.api.removeFriend(u.id).subscribe({
              next: async () => {
                this.refreshFriendsSet();
                const t = await this.toastCtrl.create({
                  message: 'Удалён из контактов',
                  duration: 2000,
                  color: 'success',
                });
                await t.present();
              },
              error: async (e) => {
                const msg =
                  (e as { error?: { message?: string } })?.error?.message || 'Не удалось удалить из друзей';
                const t = await this.toastCtrl.create({ message: String(msg), duration: 2500, color: 'danger' });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  async confirmBlockUser(): Promise<void> {
    const u = this.user();
    if (!u?.id || this.isSelf()) return;
    const wasFriend = this.friendIdSet().has(u.id);
    await this.dismissMorePopover();
    const alert = await this.alertCtrl.create({
      header: wasFriend ? 'Удалить из друзей и заблокировать?' : 'Заблокировать пользователя?',
      message: wasFriend
        ? 'Контакт будет удалён из списка друзей. Пользователь не сможет писать вам и видеть ваши фото и статус в личных чатах.'
        : 'Пользователь не сможет писать вам и видеть ваши фото и статус в личных чатах.',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: wasFriend ? 'Удалить и заблокировать' : 'Заблокировать',
          role: 'destructive',
          handler: () => {
            const id = u.id;
            const pipeline = wasFriend
              ? this.api.removeFriend(id).pipe(
                  catchError(() => of(null)),
                  switchMap(() => this.api.blockUser(id)),
                )
              : this.api.blockUser(id);

            pipeline.subscribe({
              next: async () => {
                this.convListRefresh.invalidate();
                this.reloadProfile();
                this.refreshFriendsSet();
                const t = await this.toastCtrl.create({
                  message: wasFriend
                    ? 'Удалён из контактов и заблокирован'
                    : 'Пользователь заблокирован',
                  duration: 2200,
                  color: 'success',
                });
                await t.present();
              },
              error: async (e) => {
                const msg =
                  (e as { error?: { message?: string } })?.error?.message ||
                  'Не удалось выполнить действие';
                const t = await this.toastCtrl.create({ message: String(msg), duration: 2500, color: 'danger' });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  async confirmUnblockUser(): Promise<void> {
    const u = this.user();
    if (!u?.id || this.isSelf()) return;
    await this.dismissMorePopover();
    const alert = await this.alertCtrl.create({
      header: 'Разблокировать?',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Разблокировать',
          handler: () => {
            this.api.unblockUser(u.id).subscribe({
              next: async () => {
                this.convListRefresh.invalidate();
                this.reloadProfile();
                this.refreshFriendsSet();
                const t = await this.toastCtrl.create({
                  message: 'Пользователь разблокирован',
                  duration: 2000,
                  color: 'success',
                });
                await t.present();
              },
              error: async () => {
                const t = await this.toastCtrl.create({
                  message: 'Не удалось разблокировать',
                  duration: 2500,
                  color: 'danger',
                });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  addFriend(): void {
    const u = this.user();
    if (!u?.id || this.isSelf()) return;
    if ((u.blockStatus ?? 'none') !== 'none') {
      void this.toastCtrl
        .create({ message: 'Недоступно при блокировке', duration: 2000, color: 'medium' })
        .then((t) => t.present());
      return;
    }
    this.api.requestFriend(u.id).subscribe({
      next: async () => {
        this.reloadProfile();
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

  revokeOutgoingFriendRequest(): void {
    const u = this.user();
    if (!u?.id) return;
    void this.dismissMorePopover();
    this.api.revokeFriendRequest(u.id).subscribe({
      next: async () => {
        this.reloadProfile();
        const t = await this.toastCtrl.create({
          message: 'Заявка отозвана',
          duration: 1600,
          color: 'success',
        });
        await t.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось отозвать заявку';
        const t = await this.toastCtrl.create({ message: String(msg), duration: 2200, color: 'danger' });
        await t.present();
      },
    });
  }

  acceptIncomingFriendRequest(): void {
    const u = this.user();
    if (!u?.id) return;
    void this.dismissMorePopover();
    this.api.acceptFriend(u.id).subscribe({
      next: async () => {
        this.refreshFriendsSet();
        this.reloadProfile();
        const t = await this.toastCtrl.create({
          message: 'Заявка принята',
          duration: 1600,
          color: 'success',
        });
        await t.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось принять заявку';
        const t = await this.toastCtrl.create({ message: String(msg), duration: 2200, color: 'danger' });
        await t.present();
      },
    });
  }

  declineIncomingFriendRequest(): void {
    const u = this.user();
    if (!u?.id) return;
    void this.dismissMorePopover();
    this.api.declineFriendRequest(u.id).subscribe({
      next: async () => {
        this.reloadProfile();
        const t = await this.toastCtrl.create({
          message: 'Заявка отклонена',
          duration: 1600,
          color: 'medium',
        });
        await t.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось отклонить';
        const t = await this.toastCtrl.create({ message: String(msg), duration: 2200, color: 'danger' });
        await t.present();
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
