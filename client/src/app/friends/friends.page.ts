import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { checkmarkOutline, personAddOutline, searchOutline } from 'ionicons/icons';
import { ChatApiService, ApiUser } from '../services/chat-api.service';

type Tab = 'friends' | 'requests';

@Component({
  selector: 'app-friends',
  standalone: true,
  templateUrl: './friends.page.html',
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
  IonSegment,
  IonSegmentButton,
  IonList,
  IonItem,
  IonLabel,
  IonSearchbar,
  IonButton,
  IonIcon,
  ],
})
export class FriendsPage {
  private api = inject(ChatApiService);
  private toastCtrl = inject(ToastController);

  tab = signal<Tab>('friends');

  friends = signal<ApiUser[]>([]);
  requests = signal<{ friendshipId: string; from: ApiUser }[]>([]);

  q = signal('');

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

  constructor() {
    addIcons({ personAddOutline, checkmarkOutline, searchOutline });
    this.load();
  }

  load() {
    this.api.listFriends().subscribe({ next: (x) => this.friends.set(x ?? []) });
    this.api.listFriendRequests().subscribe({ next: (x) => this.requests.set(x ?? []) });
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

  onSearchInput(ev: Event) {
    this.q.set((ev as CustomEvent).detail?.value ?? '');
  }
}

