import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButtons,
  IonIcon,
  IonItem,
  IonList,
  IonLabel,
  IonNote,
  IonAvatar,
  IonButton,
  IonRefresher,
  IonRefresherContent,
} from '@ionic/angular/standalone';
import { HeaderUserMenuComponent } from '../shared/header-user-menu/header-user-menu.component';
import { Router, RouterLink } from '@angular/router';
import { addIcons } from 'ionicons';
import {
  attachOutline,
  chatbubblesOutline,
  imageOutline,
  micOutline,
  peopleOutline,
  personCircleOutline,
  refreshOutline,
  videocamOutline,
} from 'ionicons/icons';
import { ChatSocketService } from '../services/chat-socket.service';
import { ConversationListRefreshService } from '../services/conversation-list-refresh.service';
import type { ConversationListItem } from '../services/chat-api.service';
import { conversationListPreviewIcon, conversationListPreviewText } from '../shared/conversation-preview';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonContent,
    IonButton,
    IonIcon,
    IonItem,
    IonList,
    IonLabel,
    IonNote,
    IonAvatar,
    IonRefresher,
    IonRefresherContent,
    HeaderUserMenuComponent,
    RouterLink,
    TgListSkeletonComponent,
  ],
})
export class HomePage {
  private chatSocket = inject(ChatSocketService);
  private router = inject(Router);
  private convListRefresh = inject(ConversationListRefreshService);
  private destroyRef = inject(DestroyRef);

  loading = signal(false);
  conversations = signal<ConversationListItem[]>([]);

  readonly showHomeListSkeleton = computed(
    () => this.loading() && this.conversations().length === 0,
  );

  constructor() {
    addIcons({
      attachOutline,
      chatbubblesOutline,
      imageOutline,
      micOutline,
      peopleOutline,
      personCircleOutline,
      refreshOutline,
      videocamOutline,
    });
    this.refresh();

    this.convListRefresh.listInvalidate$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.chatSocket.listConversations().subscribe({
        next: (rows) => this.conversations.set(rows ?? []),
        error: () => {},
      });
    });
  }

  refresh(ev?: CustomEvent) {
    this.loading.set(true);
    this.chatSocket.listConversations().subscribe({
      next: (rows) => this.conversations.set(rows ?? []),
      error: () => this.conversations.set([]),
      complete: () => {
        this.loading.set(false);
        (ev?.target as { complete?: () => void } | undefined)?.complete?.();
      },
    });
  }

  openChat(id: string) {
    this.router.navigate(['/chat/tabs/chats', id]);
  }

  listPreviewText(last: ConversationListItem['lastMessage']) {
    return conversationListPreviewText(last, '');
  }

  listPreviewIcon(last: ConversationListItem['lastMessage']): string | null {
    return conversationListPreviewIcon(last);
  }
}
