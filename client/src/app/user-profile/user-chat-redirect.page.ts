import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonContent,
  IonSpinner,
  IonButton,
} from '@ionic/angular/standalone';
import { CommonModule } from '@angular/common';
import { ChatApiService } from '../services/chat-api.service';
import { ChatSocketService } from '../services/chat-socket.service';
import { switchMap } from 'rxjs/operators';
import { of } from 'rxjs';

/**
 * По переходу на /user/:username открываем чат с этим пользователем:
 * получаем пользователя по username → создаём/получаем личный диалог → редирект в чат.
 */
@Component({
  selector: 'app-user-chat-redirect',
  standalone: true,
  imports: [IonContent, IonSpinner, IonButton, CommonModule, RouterLink],
  template: `
    <ion-content class="ion-padding ion-text-center">
      @if (loading) {
        <p class="ion-padding-top">Открываем чат…</p>
        <ion-spinner name="crescent"></ion-spinner>
      } @else if (error) {
        <p class="ion-padding-top">{{ error }}</p>
        <ion-button fill="clear" routerLink="/chat/tabs/chats">К чатам</ion-button>
      }
    </ion-content>
  `,
})
export class UserChatRedirectPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = inject(ChatApiService);
  private chatSocket = inject(ChatSocketService);

  loading = true;
  error: string | null = null;

  ngOnInit(): void {
    const username = this.route.snapshot.paramMap.get('username');
    if (!username) {
      this.loading = false;
      this.error = 'Не указан пользователь';
      return;
    }

    this.api
      .getUserByUsername(username)
      .pipe(
        switchMap((user) =>
          user?.id
            ? this.chatSocket.createDirectConversation(user.id)
            : of(null),
        ),
      )
      .subscribe({
        next: (res) => {
          if (res?.id) {
            this.router.navigate(['/chat/tabs/chats', res.id]);
          } else {
            this.loading = false;
            this.error = 'Не удалось открыть чат';
          }
        },
        error: () => {
          this.loading = false;
          this.error = 'Пользователь не найден';
        },
      });
  }
}
