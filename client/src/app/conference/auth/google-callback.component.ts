import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { GoogleAuthService } from './google-auth.service';
import { IonContent, IonSpinner, IonButton } from '@ionic/angular/standalone';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-google-callback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content class="ion-padding">
      <div class="callback-container">
        <ion-spinner name="crescent"></ion-spinner>
        <h2>Обработка авторизации Google...</h2>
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
export class GoogleCallbackComponent implements OnInit {
  error: string | null = null;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private googleAuthService: GoogleAuthService,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.handleCallback();
  }

  private async handleCallback(): Promise<void> {
    const code = this.route.snapshot.queryParams['code'];
    const state = this.route.snapshot.queryParams['state'];
    if (code && state) {
      this.router.navigate(['/auth/google-callback'], { queryParams: this.route.snapshot.queryParams });
      return;
    }
    try {
      const err = this.route.snapshot.queryParams['error'];
      if (err) throw new Error(`Ошибка авторизации: ${err}`);
      if (!code || !state) throw new Error('Отсутствуют параметры авторизации');
      await this.googleAuthService.handleCallback(code, state);
      await new Promise((r) => setTimeout(r, 300));
      this.router.navigate(['/conference/home']);
    } catch (e: any) {
      this.error = e?.message || 'Ошибка авторизации';
      this.cdr.markForCheck();
    }
  }

  goBack(): void {
    this.router.navigate(['/conference/authentication']);
  }
}
