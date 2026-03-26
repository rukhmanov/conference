import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCheckbox,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { addOutline } from 'ionicons/icons';
import { ChatApiService, ApiUser } from '../services/chat-api.service';

@Component({
  selector: 'app-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './groups.page.html',
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonInput,
    IonButton,
    IonIcon,
    IonCheckbox,
  ],
})
export class GroupsPage {
  private api = inject(ChatApiService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);

  groups = signal<{ id: string; name: string; avatarUrl: string | null }[]>([]);
  friends = signal<ApiUser[]>([]);

  creatingName = signal('');
  selectedMemberIds = signal<Set<string>>(new Set());

  constructor() {
    addIcons({ addOutline });
    this.load();
  }

  load() {
    this.api.listGroups().subscribe({ next: (x) => this.groups.set(x ?? []) });
    this.api.listFriends().subscribe({ next: (x) => this.friends.set(x ?? []) });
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

