import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonCard,
  IonCardContent,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { starOutline } from 'ionicons/icons';
import { ChatApiService } from '../services/chat-api.service';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

export type SavedListItem = {
  messageId: string;
  conversationId: string;
  senderId: string;
  seq: number;
  preview: string;
  savedAt: string;
};

@Component({
  selector: 'app-saved-messages',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './saved-messages.page.html',
  styleUrls: ['./saved-messages.page.scss'],
  imports: [
    CommonModule,
    TgPageHeaderComponent,
    TgListSkeletonComponent,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonIcon,
    IonCard,
    IonCardContent,
  ],
})
export class SavedMessagesPage implements OnInit {
  private api = inject(ChatApiService);
  private router = inject(Router);

  loading = signal(true);
  items = signal<SavedListItem[]>([]);

  constructor() {
    addIcons({ starOutline });
  }

  ngOnInit(): void {
    this.api.listSavedMessages(80).subscribe({
      next: (r) => {
        this.items.set((r.items ?? []) as SavedListItem[]);
        this.loading.set(false);
      },
      error: () => {
        this.items.set([]);
        this.loading.set(false);
      },
    });
  }

  navigateBack(): void {
    void this.router.navigate(['/chat/tabs/settings']);
  }

  open(item: SavedListItem): void {
    void this.router.navigate(['/chat/tabs/chats', item.conversationId], {
      queryParams: { messageId: item.messageId },
    });
  }

  formatSavedAt(iso: string): string {
    try {
      const d = new Date(iso);
      return d.toLocaleString(undefined, {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  }
}
