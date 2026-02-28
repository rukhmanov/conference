import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonAvatar, IonSpinner } from '@ionic/angular/standalone';
import { CommonModule } from '@angular/common';
import { ChatApiService } from '../services/chat-api.service';

@Component({
  selector: 'app-user-profile',
  standalone: true,
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonAvatar,
    IonSpinner,
    CommonModule,
  ],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start">
          <ion-back-button defaultHref="/tabs/chats"></ion-back-button>
        </ion-buttons>
        <ion-title>Профиль</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      @if (loading) {
        <div class="profile-loading"><ion-spinner name="crescent"></ion-spinner></div>
      } @else if (error) {
        <p class="ion-text-center ion-padding">{{ error }}</p>
      } @else if (user) {
        <div class="profile-card">
          <ion-avatar class="profile-avatar">
            @if (user.avatarUrl) {
              <img [src]="user.avatarUrl" [alt]="user.displayName" />
            }
          </ion-avatar>
          <h2>{{ user.displayName }}</h2>
          <p class="username">&#64;{{ user.username }}</p>
        </div>
      }
    </ion-content>
  `,
  styles: [
    `
      .profile-loading {
        display: flex;
        justify-content: center;
        padding: 48px;
      }
      .profile-card {
        text-align: center;
        padding: 24px;
      }
      .profile-avatar {
        width: 80px;
        height: 80px;
        margin: 0 auto 16px;
      }
      .username {
        color: var(--ion-color-medium);
        font-size: 14px;
      }
    `,
  ],
})
export class UserProfilePage {
  private route = inject(ActivatedRoute);
  private api = inject(ChatApiService);

  user: { id: string; username: string; displayName: string; avatarUrl: string | null } | null = null;
  loading = true;
  error: string | null = null;

  ngOnInit(): void {
    const username = this.route.snapshot.paramMap.get('username');
    if (!username) {
      this.loading = false;
      this.error = 'Не указан пользователь';
      return;
    }
    this.api.getUserByUsername(username).subscribe({
      next: (u) => {
        this.user = u;
        this.loading = false;
      },
      error: () => {
        this.error = 'Пользователь не найден';
        this.loading = false;
      },
    });
  }
}
