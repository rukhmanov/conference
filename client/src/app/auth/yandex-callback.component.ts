import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { YandexAuthService } from './yandex-auth.service';
import { AuthService } from './auth.service';
import { ChatApiService } from '../services/chat-api.service';
import { IonContent, IonSpinner, IonButton } from '@ionic/angular/standalone';
import { CommonModule } from '@angular/common';
import { ToastController } from '@ionic/angular';

@Component({
  selector: 'app-yandex-callback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content class="ion-padding">
      <div class="callback-container">
        <ion-spinner name="crescent"></ion-spinner>
        <h2>Обработка авторизации Яндекс...</h2>
        <p *ngIf="error" class="error">{{ error }}</p>
        <ion-button *ngIf="error" (click)="goBack()">Назад к входу</ion-button>
      </div>
    </ion-content>
  `,
  styles: [
    `
      .callback-container {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        min-height: 100%;
        text-align: center;
      }
      .error { color: var(--ion-color-danger); margin-top: 16px; }
    `,
  ],
  standalone: true,
  imports: [IonContent, IonSpinner, IonButton, CommonModule],
})
export class YandexCallbackComponent implements OnInit {
  error: string | null = null;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private yandexAuthService: YandexAuthService,
    private authService: AuthService,
    private chatApi: ChatApiService,
    private toastController: ToastController,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.handleCallback();
  }

  private async handleCallback(): Promise<void> {
    try {
      const code = this.route.snapshot.queryParams['code'];
      const state = this.route.snapshot.queryParams['state'];
      const err = this.route.snapshot.queryParams['error'];
      if (err) throw new Error(`Ошибка авторизации: ${err}`);
      if (!code || !state) throw new Error('Отсутствуют параметры авторизации');
      await this.yandexAuthService.handleCallback(code, state);
      await new Promise((r) => setTimeout(r, 300));
      const returnSection = localStorage.getItem('auth_return_section');
      localStorage.removeItem('auth_return_section');
      if (returnSection === 'conference') {
        this.router.navigate(['/conference/home']);
        return;
      }
      const oauthTab = localStorage.getItem('auth_oauth_tab');
      localStorage.removeItem('auth_oauth_tab');
      const synced = await firstValueFrom(this.chatApi.syncMe()).catch(() => null);
      const me = synced ?? await firstValueFrom(this.chatApi.getMe()).catch(() => null);
      if (oauthTab === 'login' && (!me || me.needsRegistration)) {
        await this.authService.clearAllAuthData();
        this.router.navigate(['/auth'], {
          queryParams: { tab: 'register', error: 'not_registered' },
          replaceUrl: true,
        });
        return;
      }
      if (oauthTab === 'register' && me && !me.needsRegistration) {
        const toast = await this.toastController.create({
          message: 'Вы уже зарегистрированы',
          duration: 3000,
          color: 'primary',
          position: 'top',
        });
        await toast.present();
      }
      const returnUrl = localStorage.getItem('auth_return_url') || '/chat/tabs/chats';
      localStorage.removeItem('auth_return_url');
      if (me?.needsRegistration) {
        this.router.navigate(['/auth/complete-registration'], { queryParams: { returnUrl } });
      } else {
        this.router.navigateByUrl(returnUrl);
      }
    } catch (e: any) {
      this.error = e?.message || 'Ошибка авторизации';
      this.cdr.markForCheck();
    }
  }

  goBack(): void {
    const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/chat/tabs/chats';
    this.router.navigate(['/auth'], { queryParams: { returnUrl } });
  }
}
