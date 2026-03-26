import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  IonIcon,
  IonLabel,
  IonList,
  IonItem,
  PopoverController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  volumeMuteOutline,
  volumeHighOutline,
  archiveOutline,
  trashOutline,
  logOutOutline,
} from 'ionicons/icons';
import { ConversationListItem } from '../../services/chat-api.service';

export type ChatContextAction =
  | 'mute'
  | 'archive'
  | 'deleteChat'
  | 'leaveGroup'
  | 'deleteGroup';

@Component({
  selector: 'app-chat-context-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, IonList, IonItem, IonIcon, IonLabel],
  template: `
    <ion-list lines="none">
      <ion-item button (click)="action('mute')" detail="false">
        <ion-icon [name]="muted ? 'volume-high-outline' : 'volume-mute-outline'" slot="start"></ion-icon>
        <ion-label>{{ muted ? 'Вкл. звук' : 'Выкл. звук' }}</ion-label>
      </ion-item>
      <ion-item button (click)="action('archive')" detail="false">
        <ion-icon name="archive-outline" slot="start"></ion-icon>
        @if (archivedForUser()) {
          <ion-label>Убрать из архива</ion-label>
        } @else {
          <ion-label>В архив</ion-label>
        }
      </ion-item>
      @if (isGroupConversation()) {
        <ion-item button (click)="action('leaveGroup')" detail="false" class="ion-color-danger">
          <ion-icon name="log-out-outline" slot="start" color="danger"></ion-icon>
          <ion-label color="danger">Покинуть группу</ion-label>
        </ion-item>
        @if (isGroupAdmin()) {
          <ion-item button (click)="action('deleteGroup')" detail="false" class="ion-color-danger">
            <ion-icon name="trash-outline" slot="start" color="danger"></ion-icon>
            <ion-label color="danger">Удалить группу</ion-label>
          </ion-item>
        }
      } @else {
        <ion-item button (click)="action('deleteChat')" detail="false" class="ion-color-danger">
          <ion-icon name="trash-outline" slot="start" color="danger"></ion-icon>
          <ion-label color="danger">Удалить чат</ion-label>
        </ion-item>
      }
    </ion-list>
  `,
  styles: [
    `
      ion-list {
        padding: 8px 0;
        min-width: 180px;
      }
      ion-item {
        --min-height: 44px;
        --padding-start: 16px;
        --padding-end: 16px;
      }
      ion-icon {
        margin-inline-end: 12px;
      }
    `,
  ],
})
export class ChatContextMenuComponent {
  private popoverCtrl = inject(PopoverController);

  conversation = input.required<ConversationListItem>();
  /**
   * Задаётся из componentProps popover (обычное поле). Не используйте input()/signal —
   * Ionic перезаписывает props boolean'ом.
   */
  muted = false;

  private conversationValue(): ConversationListItem | undefined {
    const c: unknown = this.conversation;
    if (typeof c === 'function') {
      // На некоторых сборках/рендерах input может быть callable-сигналом.
      try {
        return (c as () => ConversationListItem | undefined)();
      } catch {
        return undefined;
      }
    }
    return c as ConversationListItem | undefined;
  }

  archivedForUser(): boolean {
    const c = this.conversationValue();
    return c?.myArchivedAt != null;
  }

  isGroupConversation(): boolean {
    return this.conversationValue()?.type === 'group';
  }

  isGroupAdmin(): boolean {
    return this.conversationValue()?.myGroupRole === 'admin';
  }

  constructor() {
    addIcons({ volumeMuteOutline, volumeHighOutline, archiveOutline, trashOutline, logOutOutline });
  }

  async action(action: ChatContextAction) {
    await this.popoverCtrl.dismiss(action);
  }
}
