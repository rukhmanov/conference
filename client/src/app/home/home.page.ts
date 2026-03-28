import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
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
import { ConversationListStoreService } from '../services/conversation-list-store.service';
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
  private router = inject(Router);
  private listStore = inject(ConversationListStoreService);

  loading = signal(false);
  readonly conversations = this.listStore.activeConversations;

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
  }

  refresh(ev?: CustomEvent) {
    this.loading.set(true);
    this.listStore.syncActiveFromServer(ev, () => this.loading.set(false));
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
