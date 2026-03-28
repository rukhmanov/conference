import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import {
  IonContent,
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonItem,
  IonLabel,
  IonText,
  IonIcon,
  IonInput,
  IonSpinner,
  IonCheckbox,
} from '@ionic/angular/standalone';
import { AuthService, AuthUser } from './auth.service';
import { LocalAuthService, User as LocalUser, LoginRequest } from './local-auth.service';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, ActivatedRoute } from '@angular/router';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { ToastController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { personOutline, eyeOutline, eyeOffOutline } from 'ionicons/icons';
import { TgPageHeaderComponent } from '../../shared/tg-page-header/tg-page-header.component';

@Component({
  selector: 'app-authentication',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './authentication.page.html',
  styleUrls: ['./authentication.page.scss'],
  standalone: true,
  imports: [
    TgPageHeaderComponent,
    IonContent,
    IonButton,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonCardTitle,
    IonItem,
    IonLabel,
    IonText,
    IonIcon,
    IonInput,
    IonSpinner,
    IonCheckbox,
    CommonModule,
    RouterModule,
    ReactiveFormsModule,
  ],
})
export class AuthenticationPage implements OnInit {
  user: AuthUser | null = null;
  localUser: LocalUser | null = null;
  isLoading = false;
  loginForm!: FormGroup;
  showPassword = false;
  oauthAgreementsAccepted = false;
  /** Включить отображение входа по email/паролю (пока скрыто) */
  showEmailAuth = false;

  constructor(
    private authService: AuthService,
    private localAuthService: LocalAuthService,
    private cdr: ChangeDetectorRef,
    private formBuilder: FormBuilder,
    private toastController: ToastController,
    private router: Router,
    private route: ActivatedRoute
  ) {
    addIcons({ personOutline, eyeOutline, eyeOffOutline });
    this.loginForm = this.formBuilder.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(6)]],
      acceptAllOAuth: [false, [Validators.requiredTrue]],
    });
    this.loginForm.get('acceptAllOAuth')?.valueChanges.subscribe(() => this.updateOAuthAgreements());
  }

  private updateOAuthAgreements(): void {
    this.oauthAgreementsAccepted = this.loginForm.get('acceptAllOAuth')?.value === true;
    this.cdr.detectChanges();
  }

  ngOnInit(): void {
    this.route.queryParams.subscribe(async (params: Record<string, string>) => {
      if (params['error'] === 'blocked' && params['message']) {
        const toast = await this.toastController.create({
          message: params['message'],
          duration: 5000,
          color: 'danger',
          position: 'top',
        });
        await toast.present();
        this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
      }
    });

    this.authService.user$.subscribe((user) => {
      this.user = user;
      this.cdr.detectChanges();
      if (user && this.router.url.startsWith('/conference/authentication')) {
        this.router.navigate(['/conference/home']);
      }
    });

    this.localAuthService.currentUser$.subscribe((localUser) => {
      this.localUser = localUser;
      this.cdr.detectChanges();
      if (localUser && this.router.url.startsWith('/conference/authentication')) {
        this.router.navigate(['/conference/home']);
      }
    });
  }

  isFieldInvalid(fieldName: string): boolean {
    const field = this.loginForm.get(fieldName);
    return !!(field && field.invalid && (field.dirty || field.touched));
  }

  getFieldError(fieldName: string): string {
    const field = this.loginForm.get(fieldName);
    if (!field?.errors) return '';
    const e = field.errors;
    if (e['required']) return 'Обязательное поле';
    if (e['email']) return 'Некорректный email';
    if (e['minlength']) return `Минимум ${e['minlength'].requiredLength} символов`;
    return 'Неверное значение';
  }

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
  }

  async onLoginSubmit(): Promise<void> {
    if (!this.loginForm.valid) {
      Object.keys(this.loginForm.controls).forEach((k) => this.loginForm.get(k)?.markAsTouched());
      return;
    }
    this.isLoading = true;
    const loginData: LoginRequest = {
      email: this.loginForm.value.email,
      password: this.loginForm.value.password,
    };
    try {
      await this.localAuthService.login(loginData).toPromise();
      const toast = await this.toastController.create({
        message: 'Вход выполнен успешно!',
        duration: 2000,
        color: 'success',
        position: 'top',
      });
      await toast.present();
      this.router.navigate(['/conference/home']);
    } catch (error: any) {
      const msg = error?.error?.message || 'Ошибка при входе';
      const toast = await this.toastController.create({
        message: msg,
        duration: 3000,
        color: 'danger',
        position: 'top',
      });
      await toast.present();
    } finally {
      this.isLoading = false;
    }
  }

  isOAuthAgreementsAccepted(): boolean {
    return this.oauthAgreementsAccepted;
  }

  async signInWithYandex(): Promise<void> {
    if (!this.isOAuthAgreementsAccepted()) return;
    localStorage.setItem('oauth_acceptTerms', 'true');
    localStorage.setItem('oauth_acceptPrivacy', 'true');
    localStorage.setItem('oauth_confirmAge', 'true');
    this.isLoading = true;
    try {
      await this.authService.signInWithYandex();
    } finally {
      this.isLoading = false;
    }
  }

  async signInWithGoogle(): Promise<void> {
    if (!this.isOAuthAgreementsAccepted()) return;
    localStorage.setItem('oauth_acceptTerms', 'true');
    localStorage.setItem('oauth_acceptPrivacy', 'true');
    localStorage.setItem('oauth_confirmAge', 'true');
    this.isLoading = true;
    try {
      await this.authService.signInWithGoogle();
    } finally {
      this.isLoading = false;
    }
  }

  async signOut(): Promise<void> {
    this.isLoading = true;
    try {
      await this.authService.clearAllAuthData();
      if (this.localUser) await this.localAuthService.logout();
      this.user = null;
      this.localUser = null;
      window.location.href = '/conference/authentication';
    } finally {
      this.isLoading = false;
    }
  }

  getUserDisplayName(): string {
    if (this.localUser) return `${this.localUser.firstName} ${this.localUser.lastName}`.trim();
    if (this.user?.provider === 'yandex' && this.user.yandexUser) {
      return this.user.yandexUser.display_name || this.user.yandexUser.real_name || 'Пользователь';
    }
    if (this.user?.provider === 'google' && this.user.googleUser) {
      const g = this.user.googleUser;
      return g.name || [g.given_name, g.family_name].filter(Boolean).join(' ') || g.email?.split('@')[0] || 'Пользователь';
    }
    return 'Пользователь';
  }

  getUserEmail(): string {
    if (this.localUser) return this.localUser.email;
    if (this.user?.provider === 'yandex' && this.user.yandexUser) return this.user.yandexUser.default_email || '';
    if (this.user?.provider === 'google' && this.user.googleUser) return this.user.googleUser.email || '';
    return '';
  }

  getProviderName(): string {
    if (this.localUser) return 'Email и пароль';
    if (this.user?.provider === 'yandex') return 'Яндекс';
    if (this.user?.provider === 'google') return 'Google';
    return '';
  }
}
