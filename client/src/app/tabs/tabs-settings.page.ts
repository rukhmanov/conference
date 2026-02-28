import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonAvatar,
  IonButton,
  IonToast,
} from '@ionic/angular/standalone';
import { CurrentUserService } from '../auth/current-user.service';
import { ChatApiService } from '../services/chat-api.service';
import { addIcons } from 'ionicons';
import { logOutOutline, personCircleOutline, shareOutline } from 'ionicons/icons';

@Component({
  selector: 'app-tabs-settings',
  standalone: true,
  templateUrl: './tabs-settings.page.html',
  styleUrls: ['./tabs-settings.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonIcon,
    IonAvatar,
    IonButton,
    IonToast,
  ],
})
export class TabsSettingsPage implements OnInit {
  private currentUser = inject(CurrentUserService);
  private api = inject(ChatApiService);

  currentUser$ = this.currentUser.currentUser$;
  loginMethodLabel$ = this.currentUser.loginMethodLabel$;
  loginEmail$ = this.currentUser.loginEmail$;

  /** Полная ссылка на чат с текущим пользователем (если есть username). */
  chatLink = signal<string | null>(null);
  copyToastOpen = signal(false);

  constructor() {
    addIcons({ logOutOutline, personCircleOutline, shareOutline });
  }

  ngOnInit(): void {
    this.api.getMe().subscribe((me) => {
      const username = me?.username?.trim();
      if (username) {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        this.chatLink.set(origin ? `${origin}/user/${encodeURIComponent(username)}` : null);
      } else {
        this.chatLink.set(null);
      }
    });
  }

  private async copyLink(): Promise<void> {
    const link = this.chatLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      this.copyToastOpen.set(true);
    } catch {
      // fallback при share — тост не показываем
    }
  }

  async shareLink(): Promise<void> {
    const link = this.chatLink();
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Чат со мной',
          text: 'Напиши мне в чате',
          url: link,
        });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          await this.copyLink();
        }
      }
    } else {
      await this.copyLink();
    }
  }

  async logout(): Promise<void> {
    await this.currentUser.signOut();
  }
}
