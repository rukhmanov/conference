import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonPopover,
  IonSpinner,
  IonAvatar,
  ToastController,
  ModalController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  chatbubbleOutline,
  videocamOutline,
  linkOutline,
  personAddOutline,
  peopleOutline,
  flagOutline,
  ellipsisVerticalOutline,
} from 'ionicons/icons';
import { ChatApiService } from '../services/chat-api.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
import { ReportModalComponent } from '../reports/report-modal.component';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

@Component({
  selector: 'app-group',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './group.page.html',
  styleUrls: ['./group.page.scss'],
  imports: [
    CommonModule,
    TgPageHeaderComponent,
    IonButtons,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonButton,
    IonIcon,
    IonSpinner,
    IonModal,
    IonPopover,
    IonAvatar,
    TgListSkeletonComponent,
  ],
})
export class GroupPage {
  private content = viewChild(IonContent);
  private api = inject(ChatApiService);
  private contactsStore = inject(ContactsDataStoreService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private modalCtrl = inject(ModalController);

  loading = signal(false);
  group = signal<{
    id: string;
    name: string;
    avatarUrl: string | null;
    createdById: string;
    conversationId: string | null;
    inviteToken: string | null;
    members: { userId: string; role: string; user?: { displayName: string; username?: string | null; avatarUrl?: string | null } | null }[];
  } | null>(null);

  copied = signal(false);
  regenerating = signal(false);
  currentUserId = signal<string | null>(null);
  addMembersOpen = signal(false);
  friends = signal<{ id: string; displayName: string; username?: string | null; avatarUrl?: string | null }[]>([]);
  addingUserId = signal<string | null>(null);

  inviteLink = computed(() => {
    const token = this.group()?.inviteToken;
    if (!token) return null;
    const base = typeof window !== 'undefined' ? window.location.origin : '';
    return `${base}/invite/${encodeURIComponent(token)}`;
  });

  isAdmin = computed(() => {
    const g = this.group();
    const uid = this.currentUserId();
    if (!g || !uid) return false;
    const m = g.members?.find((x) => x.userId === uid);
    return m?.role === 'admin';
  });

  friendsNotInGroup = computed(() => {
    const g = this.group();
    const list = this.friends();
    if (!g?.members) return list;
    const memberIds = new Set(g.members.map((x) => x.userId));
    return list.filter((f) => !memberIds.has(f.id));
  });

  constructor() {
    addIcons({
      chatbubbleOutline,
      videocamOutline,
      linkOutline,
      personAddOutline,
      peopleOutline,
      flagOutline,
      ellipsisVerticalOutline,
    });
    this.load();
    this.api.getMe().subscribe({
      next: (u) => this.currentUserId.set(u?.id ?? null),
      error: () => {},
    });
  }

  load() {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    if (!id) return;
    this.loading.set(true);
    this.api.getGroup(id).subscribe({
      next: (g) => this.group.set(g),
      error: () => this.group.set(null),
      complete: () => this.loading.set(false),
    });
  }

  openChat() {
    const convoId = this.group()?.conversationId ?? null;
    if (!convoId) return;
    void this.router.navigate(['/chat/tabs/chats', convoId]);
  }

  /** Назад: в чат группы или в список чатов, если беседы ещё нет. */
  goBack(): void {
    const convoId = this.group()?.conversationId?.trim();
    if (convoId) {
      void this.router.navigate(['/chat/tabs/chats', convoId]);
      return;
    }
    void this.router.navigate(['/chat/tabs/chats']);
  }

  startVideo() {
    const convoId = this.group()?.conversationId ?? null;
    if (!convoId) return;
    this.api.createRoomLink(convoId).subscribe({
      next: (r) => {
        if (r?.roomName) {
          void this.router.navigate(['/conference/room', r.roomName], {
            queryParams: { chat: convoId },
          });
        }
      },
    });
  }

  openInfo() {
    const el = document.getElementById('group-participants-anchor');
    const top = el?.offsetTop ?? 0;
    void this.content()?.scrollToPoint(0, top, 280);
  }

  async openReportGroup(): Promise<void> {
    const g = this.group();
    if (!g?.id) return;
    const modal = await this.modalCtrl.create({
      component: ReportModalComponent,
      componentProps: {
        targetType: 'group',
        groupId: g.id,
        groupName: g.name,
      },
    });
    await modal.present();
  }

  async copyInviteLink() {
    const link = this.inviteLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      this.copied.set(true);
      const t = await this.toastCtrl.create({ message: 'Ссылка скопирована', duration: 1500 });
      await t.present();
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      const t = await this.toastCtrl.create({ message: 'Не удалось скопировать', color: 'warning', duration: 2000 });
      await t.present();
    }
  }

  regenerateLink() {
    const id = this.group()?.id;
    if (!id) return;
    this.regenerating.set(true);
    this.api.regenerateGroupInviteLink(id).subscribe({
      next: (res) => {
        this.group.update((g) => (g ? { ...g, inviteToken: res.inviteToken } : null));
      },
      error: async () => {
        const t = await this.toastCtrl.create({ message: 'Не удалось обновить ссылку', color: 'danger', duration: 2000 });
        await t.present();
      },
      complete: () => this.regenerating.set(false),
    });
  }

  openAddMembers() {
    this.addMembersOpen.set(true);
    const cached = this.contactsStore.friends();
    if (cached.length > 0) {
      this.friends.set(cached);
      return;
    }
    this.api.listFriends().subscribe({
      next: (list) => this.friends.set(list ?? []),
      error: () => this.friends.set([]),
    });
  }

  addFriendToGroup(friendId: string) {
    const id = this.group()?.id;
    if (!id) return;
    this.addingUserId.set(friendId);
    this.api.addGroupMember(id, friendId).subscribe({
      next: () => {
        this.load();
        this.friends.update((list) => list.filter((f) => f.id !== friendId));
      },
      error: async () => {
        this.addingUserId.set(null);
        const t = await this.toastCtrl.create({ message: 'Не удалось добавить', color: 'danger', duration: 2000 });
        await t.present();
      },
      complete: () => this.addingUserId.set(null),
    });
  }

  removeMember(userId: string) {
    const id = this.group()?.id;
    if (!id) return;
    this.api.removeGroupMember(id, userId).subscribe({
      next: (res) => {
        if (res?.groupDeleted === true) {
          void this.router.navigate(['/chat/tabs/groups']);
          void this.toastCtrl
            .create({ message: 'Группа удалена', duration: 1500, color: 'success' })
            .then((t) => t.present());
          return;
        }
        this.load();
      },
      error: async () => {
        const t = await this.toastCtrl.create({ message: 'Не удалось удалить', color: 'danger', duration: 2000 });
        await t.present();
      },
    });
  }
}
