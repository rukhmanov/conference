import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Input,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonAvatar,
  IonSearchbar,
  IonIcon,
  IonNote,
  IonText,
  ModalController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  personCircleOutline,
  chatbubblesOutline,
  peopleOutline,
} from 'ionicons/icons';
import type { ConversationListItem } from '../services/chat-api.service';

@Component({
  selector: 'app-forward-pick-chat-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./forward-pick-chat-modal.component.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonAvatar,
    IonSearchbar,
    IonIcon,
    IonNote,
    IonText,
  ],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-title>Кому переслать</ion-title>
        <ion-buttons slot="end">
          <ion-button fill="clear" (click)="cancel()">Отмена</ion-button>
        </ion-buttons>
      </ion-toolbar>
      <ion-toolbar>
        <ion-searchbar
          class="tg-forward-pick-search"
          placeholder="Поиск по чатам"
          [debounce]="180"
          (ionInput)="onSearch($event)"
          animated="true"
        ></ion-searchbar>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      @if (filtered().length === 0) {
        <ion-text color="medium" class="ion-padding ion-text-center" style="display: block">
          <p>Нет подходящих чатов</p>
        </ion-text>
      } @else {
        <ion-list class="tg-forward-pick-list" lines="full">
          @for (c of filtered(); track c.id) {
            <ion-item button="true" detail="true" (click)="pick(c)">
              <ion-avatar slot="start">
                @if (c.avatarUrl) {
                  <img [src]="c.avatarUrl" alt="" referrerpolicy="no-referrer" />
                } @else {
                  <ion-icon [name]="avatarIcon(c)"></ion-icon>
                }
              </ion-avatar>
              <ion-label>
                <h2>{{ c.title }}</h2>
                <p>{{ subtitle(c) }}</p>
              </ion-label>
              @if (c.id === currentConversationId) {
                <ion-note slot="end">Сейчас</ion-note>
              }
            </ion-item>
          }
        </ion-list>
      }
    </ion-content>
  `,
})
export class ForwardPickChatModalComponent {
  private modalCtrl = inject(ModalController);

  @Input() conversations: ConversationListItem[] = [];
  @Input() currentConversationId = '';

  private readonly search = signal('');

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const rows = this.conversations;
    if (!q) return rows;
    return rows.filter((c) => (c.title || '').toLowerCase().includes(q));
  });

  constructor() {
    addIcons({ personCircleOutline, chatbubblesOutline, peopleOutline });
  }

  avatarIcon(c: ConversationListItem): string {
    if (c.type === 'group') return 'people-outline';
    if (c.type === 'self') return 'chatbubbles-outline';
    return 'person-circle-outline';
  }

  subtitle(c: ConversationListItem): string {
    if (c.type === 'group') {
      const n = c.groupMemberCount;
      return n != null ? `Группа · ${n} участн.` : 'Группа';
    }
    if (c.type === 'self') return 'Избранное';
    return 'Личные сообщения';
  }

  onSearch(ev: Event): void {
    const v = (ev as CustomEvent<{ value?: string }>)?.detail?.value ?? '';
    this.search.set(v);
  }

  cancel(): void {
    void this.modalCtrl.dismiss(null, 'cancel');
  }

  pick(c: ConversationListItem): void {
    void this.modalCtrl.dismiss({ targetConversationId: c.id });
  }
}
