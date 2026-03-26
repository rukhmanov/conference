import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import {
  IonAvatar,
  IonButton,
  IonIcon,
  IonPopover,
} from '@ionic/angular/standalone';
import { CurrentUserService } from '../../auth/current-user.service';
import { addIcons } from 'ionicons';
import { logOutOutline, logInOutline, personCircleOutline } from 'ionicons/icons';

@Component({
  selector: 'app-header-user-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, IonAvatar, IonButton, IonIcon, IonPopover],
  template: `
    @if (currentUser$ | async; as user) {
      <ion-avatar id="header-user-avatar" button>
        @if (user.avatarUrl) {
          <img [src]="user.avatarUrl" [alt]="user.displayName" referrerpolicy="no-referrer" />
        } @else {
          <ion-icon name="person-circle-outline"></ion-icon>
        }
      </ion-avatar>
      <ion-popover trigger="header-user-avatar" triggerAction="click">
        <ng-template>
          <div class="user-popover-content">
            <p class="user-name">{{ user.displayName }}</p>
            <ion-button expand="block" color="danger" fill="outline" (click)="logout()">
              <ion-icon name="log-out-outline"></ion-icon>
              Выйти
            </ion-button>
          </div>
        </ng-template>
      </ion-popover>
    } @else {
      <ion-button fill="outline" size="small" (click)="goToLogin()">
        <ion-icon name="log-in-outline"></ion-icon>
        Войти
      </ion-button>
    }
  `,
  styles: [
    `
      ion-avatar {
        width: 36px;
        height: 36px;
        cursor: pointer;
      }
      ion-avatar img {
        object-fit: cover;
      }
      ion-avatar ion-icon {
        font-size: 36px;
        color: var(--ion-color-medium);
      }
      .user-popover-content {
        padding: 12px 16px;
        min-width: 200px;
      }
      .user-name {
        margin: 0 0 12px 0;
        font-weight: 600;
        font-size: 1rem;
      }
    `,
  ],
})
export class HeaderUserMenuComponent {
  private currentUserService = inject(CurrentUserService);
  private router = inject(Router);

  currentUser$ = this.currentUserService.currentUser$;

  constructor() {
    addIcons({ logOutOutline, logInOutline, personCircleOutline });
  }

  goToLogin(): void {
    this.router.navigate(['/auth']);
  }

  async logout(): Promise<void> {
    await this.currentUserService.signOut();
  }
}
