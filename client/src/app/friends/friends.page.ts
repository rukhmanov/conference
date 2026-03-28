import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  IonAvatar,
  IonBadge,
  IonButton,
  IonButtons,
  IonContent,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  arrowUndoOutline,
  checkmarkOutline,
  closeOutline,
  personAddOutline,
  personCircleOutline,
  searchOutline,
} from 'ionicons/icons';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ChatApiService, ApiUser } from '../services/chat-api.service';
import { ContactsRealtimeService } from '../services/contacts-realtime.service';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

type Tab = 'friends' | 'requests';

@Component({
  selector: 'app-friends',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './friends.page.html',
  styleUrls: ['./friends.page.scss'],
  imports: [
    CommonModule,
    TgPageHeaderComponent,
    IonContent,
  IonSegment,
  IonSegmentButton,
  IonList,
  IonListHeader,
  IonAvatar,
  IonItem,
  IonLabel,
  IonSearchbar,
  IonButton,
  IonBadge,
  IonIcon,
  TgListSkeletonComponent,
  ],
})
export class FriendsPage {
  private api = inject(ChatApiService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private contactsRt = inject(ContactsRealtimeService);
  private destroyRef = inject(DestroyRef);

  tab = signal<Tab>('friends');

  friends = signal<ApiUser[]>([]);
  requests = signal<{ friendshipId: string; from: ApiUser }[]>([]);
  outgoing = signal<{ friendshipId: string; to: ApiUser }[]>([]);

  q = signal('');
  /** Первая загрузка списков контактов и заявок (без повторного скелетона при loadRequestsOnly). */
  listLoading = signal(true);

  readonly showFriendsSkeleton = computed(
    () => this.listLoading() && this.tab() === 'friends' && this.friends().length === 0,
  );

  readonly showRequestsSkeleton = computed(
    () =>
      this.listLoading() &&
      this.tab() === 'requests' &&
      this.requests().length === 0 &&
      this.outgoing().length === 0,
  );

  filteredFriends = computed(() => {
    const list = this.friends();
    const query = this.q().trim().toLowerCase();
    if (!query) return list;
    return list.filter(
      (u) =>
        u.displayName?.toLowerCase().includes(query) ||
        u.email?.toLowerCase().includes(query) ||
        u.username?.toLowerCase().includes(query)
    );
  });

  /** Бейдж на сегменте «Заявки» — только входящие (исходящие не считаем). */
  readonly requestsTabBadge = this.contactsRt.incomingPendingCount;

  constructor() {
    addIcons({
      personAddOutline,
      personCircleOutline,
      checkmarkOutline,
      searchOutline,
      closeOutline,
      arrowUndoOutline,
    });
    this.load();
    this.contactsRt.contactsSync$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadRequestsOnly());
  }

  load() {
    this.listLoading.set(true);
    forkJoin({
      friends: this.api.listFriends(),
      incoming: this.api.listFriendRequests(),
      outgoing: this.api.listOutgoingFriendRequests(),
    }).subscribe({
      next: ({ friends, incoming, outgoing }) => {
        this.friends.set(friends ?? []);
        this.requests.set(incoming ?? []);
        this.outgoing.set(outgoing ?? []);
        this.contactsRt.seedPendingCountsFromHttp(
          (incoming ?? []).length,
          (outgoing ?? []).length,
        );
        this.listLoading.set(false);
      },
      error: () => {
        this.friends.set([]);
        this.requests.set([]);
        this.outgoing.set([]);
        this.listLoading.set(false);
      },
    });
  }

  private loadRequestsOnly() {
    forkJoin({
      incoming: this.api.listFriendRequests(),
      outgoing: this.api.listOutgoingFriendRequests(),
    }).subscribe({
      next: ({ incoming, outgoing }) => {
        this.requests.set(incoming ?? []);
        this.outgoing.set(outgoing ?? []);
      },
      error: () => {},
    });
  }

  async requestFriend(id: string) {
    this.api.requestFriend(id).subscribe({
      next: async () => {
        const toast = await this.toastCtrl.create({ message: 'Заявка отправлена', duration: 1600, color: 'success' });
        await toast.present();
        this.load();
      },
      error: async (e) => {
        const toast = await this.toastCtrl.create({
          message: e?.error?.message || 'Не удалось отправить заявку',
          duration: 2000,
          color: 'danger',
        });
        await toast.present();
      },
    });
  }

  async acceptFriend(id: string) {
    this.api.acceptFriend(id).subscribe({
      next: async () => {
        const toast = await this.toastCtrl.create({ message: 'Заявка принята', duration: 1600, color: 'success' });
        await toast.present();
        this.load();
      },
      error: async (e) => {
        const toast = await this.toastCtrl.create({
          message: e?.error?.message || 'Не удалось принять заявку',
          duration: 2000,
          color: 'danger',
        });
        await toast.present();
      },
    });
  }

  async declineFriend(id: string) {
    this.api.declineFriendRequest(id).subscribe({
      next: async () => {
        const toast = await this.toastCtrl.create({ message: 'Заявка отклонена', duration: 1600, color: 'medium' });
        await toast.present();
        this.load();
      },
      error: async (e) => {
        const toast = await this.toastCtrl.create({
          message: e?.error?.message || 'Не удалось отклонить',
          duration: 2000,
          color: 'danger',
        });
        await toast.present();
      },
    });
  }

  async revokeFriend(id: string) {
    this.api.revokeFriendRequest(id).subscribe({
      next: async () => {
        const toast = await this.toastCtrl.create({ message: 'Заявка отозвана', duration: 1600, color: 'success' });
        await toast.present();
        this.load();
      },
      error: async (e) => {
        const toast = await this.toastCtrl.create({
          message: e?.error?.message || 'Не удалось отозвать заявку',
          duration: 2000,
          color: 'danger',
        });
        await toast.present();
      },
    });
  }

  async openUserProfile(u: ApiUser): Promise<void> {
    const name = u.username?.trim();
    if (!name) {
      const t = await this.toastCtrl.create({
        message: 'У пользователя не задан никнейм — профиль недоступен',
        duration: 2200,
        color: 'medium',
      });
      await t.present();
      return;
    }
    void this.router.navigate(['/chat/tabs/chats/user', name]);
  }

  onSearchInput(ev: Event) {
    this.q.set((ev as CustomEvent).detail?.value ?? '');
  }
}

