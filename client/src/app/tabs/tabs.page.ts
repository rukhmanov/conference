import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { chatbubbleOutline, peopleOutline, settingsOutline } from 'ionicons/icons';
import { ContactsRealtimeService } from '../services/contacts-realtime.service';
import { ConversationListStoreService } from '../services/conversation-list-store.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';

@Component({
  selector: 'app-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './tabs.page.html',
  styleUrls: ['./tabs.page.scss'],
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    IonIcon,
  ],
})
export class TabsPage {
  private contactsRt = inject(ContactsRealtimeService);
  private conversationListStore = inject(ConversationListStoreService);
  private contactsDataStore = inject(ContactsDataStoreService);

  /** Только входящие заявки (сокет `contacts:sync`). */
  readonly chatsUnreadBadge = this.conversationListStore.chatsUnreadBadge;
  readonly contactsRequestsBadge = this.contactsRt.incomingPendingCount;

  constructor() {
    addIcons({
      chatbubbleOutline,
      peopleOutline,
      settingsOutline,
    });
    this.conversationListStore.bootstrapActiveIfEmpty();
    this.contactsDataStore.bootstrapIfNeverLoaded();
  }
}
