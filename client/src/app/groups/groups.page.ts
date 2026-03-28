import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  IonButton,
  IonCheckbox,
  IonContent,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { addOutline } from 'ionicons/icons';
import { forkJoin } from 'rxjs';
import { ChatApiService, ApiUser } from '../services/chat-api.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

@Component({
  selector: 'app-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './groups.page.html',
  imports: [
    CommonModule,
    TgPageHeaderComponent,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonInput,
    IonButton,
    IonIcon,
    IonCheckbox,
    TgListSkeletonComponent,
  ],
})
export class GroupsPage {
  private api = inject(ChatApiService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private contactsStore = inject(ContactsDataStoreService);

  groups = signal<{ id: string; name: string; avatarUrl: string | null }[]>([]);
  friends = signal<ApiUser[]>([]);
  pageLoading = signal(true);

  readonly showFriendsPickSkeleton = computed(
    () => this.pageLoading() && this.friends().length === 0,
  );

  readonly showGroupsListSkeleton = computed(
    () => this.pageLoading() && this.groups().length === 0,
  );

  creatingName = signal('');
  selectedMemberIds = signal<Set<string>>(new Set());

  constructor() {
    addIcons({ addOutline });
    this.load();
  }

  load() {
    this.pageLoading.set(true);
    const cachedFriends = this.contactsStore.friends();
    if (cachedFriends.length > 0) {
      this.friends.set(cachedFriends);
      this.api.listGroups().subscribe({
        next: (groups) => {
          this.groups.set(groups ?? []);
          this.pageLoading.set(false);
        },
        error: () => {
          this.groups.set([]);
          this.pageLoading.set(false);
        },
      });
      return;
    }
    forkJoin({
      groups: this.api.listGroups(),
      friends: this.api.listFriends(),
    }).subscribe({
      next: ({ groups, friends }) => {
        this.groups.set(groups ?? []);
        this.friends.set(friends ?? []);
        this.pageLoading.set(false);
      },
      error: () => {
        this.groups.set([]);
        this.friends.set([]);
        this.pageLoading.set(false);
      },
    });
  }

  toggleMember(userId: string, checked: boolean) {
    const next = new Set(this.selectedMemberIds());
    if (checked) next.add(userId);
    else next.delete(userId);
    this.selectedMemberIds.set(next);
  }

  async create() {
    const name = this.creatingName().trim();
    if (!name) return;
    const memberIds = Array.from(this.selectedMemberIds());
    this.api.createGroup({ name, memberIds }).subscribe({
      next: async (res) => {
        this.creatingName.set('');
        this.selectedMemberIds.set(new Set());
        const toast = await this.toastCtrl.create({ message: 'Группа создана', duration: 1600, color: 'success' });
        await toast.present();
        this.load();
        this.router.navigate(['/chat/tabs/groups', res.group.id]);
      },
      error: async (e) => {
        const toast = await this.toastCtrl.create({
          message: e?.error?.message || 'Не удалось создать группу',
          duration: 2000,
          color: 'danger',
        });
        await toast.present();
      },
    });
  }

  openGroup(id: string) {
    this.router.navigate(['/chat/tabs/groups', id]);
  }
}

