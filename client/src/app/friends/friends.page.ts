import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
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
import { ChatApiService, ApiUser } from '../services/chat-api.service';
import { ContactsRealtimeService } from '../services/contacts-realtime.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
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
  private contactsStore = inject(ContactsDataStoreService);

  tab = signal<Tab>('friends');

  readonly friends = this.contactsStore.friends;
  readonly requests = this.contactsStore.requests;
  readonly outgoing = this.contactsStore.outgoing;

  q = signal('');

  readonly showFriendsSkeleton = computed(
    () => this.tab() === 'friends' && this.contactsStore.listLoading() && this.friends().length === 0,
  );

  readonly showRequestsSkeleton = computed(
    () =>
      this.tab() === 'requests' &&
      this.contactsStore.listLoading() &&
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
        u.username?.toLowerCase().includes(query),
    );
  });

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
    this.contactsStore.ensureFreshOnContactsEnter();
  }

  async requestFriend(id: string) {
    this.api.requestFriend(id).subscribe({
      next: async () => {
        const toast = await this.toastCtrl.create({ message: 'Заявка отправлена', duration: 1600, color: 'success' });
        await toast.present();
        this.contactsStore.refreshAll(false);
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
        this.contactsStore.refreshAll(false);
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
        this.contactsStore.refreshAll(false);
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
        this.contactsStore.refreshAll(false);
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
