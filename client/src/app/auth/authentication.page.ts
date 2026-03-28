import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import {
  IonContent,
  IonButton,
  IonItem,
  IonLabel,
  IonText,
  IonIcon,
  IonInput,
  IonSpinner,
  IonCheckbox,
  IonSegment,
  IonSegmentButton,
} from '@ionic/angular/standalone';
import { AuthService, AuthUser } from './auth.service';
import { LocalAuthService, User as LocalUser, LoginRequest, RegisterRequest } from './local-auth.service';
import { ChatApiService } from '../services/chat-api.service';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute, RouterLink } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule, AbstractControl, ValidationErrors } from '@angular/forms';
import { ToastController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { eyeOutline, eyeOffOutline } from 'ionicons/icons';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';

function passwordMatchValidator(g: AbstractControl): ValidationErrors | null {
  const pass = g.get('password')?.value;
  const confirm = g.get('confirmPassword')?.value;
  if (!pass || !confirm) return null;
  return pass === confirm ? null : { mismatch: true };
}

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
    IonItem,
    IonLabel,
    IonText,
    IonIcon,
    IonInput,
    IonSpinner,
    IonCheckbox,
    IonSegment,
    IonSegmentButton,
    CommonModule,
    ReactiveFormsModule,
    RouterLink,
  ],
})
export class AuthenticationPage implements OnInit {
  private authService = inject(AuthService);
  private localAuthService = inject(LocalAuthService);
  private cdr = inject(ChangeDetectorRef);
  private formBuilder = inject(FormBuilder);
  private toastController = inject(ToastController);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private chatApi = inject(ChatApiService);

  /** Не дёргать navigate несколько раз подряд из user$/localUser$. */
  private redirectFromAuthInFlight = false;

  /** Пока уводим в чат после OAuth/сессии — не показываем промежуточную карточку «имя + Выйти». */
  enteringApp = signal(false);

  user: AuthUser | null = null;
  localUser: LocalUser | null = null;
  isLoading = false;
  loginForm!: FormGroup;
  registerForm!: FormGroup;
  showPassword = false;
  oauthAgreementsAccepted = false;
  mode = signal<'login' | 'register'>('login');
  /** Включить отображение входа по email/паролю (пока скрыто) */
  showEmailAuth = false;

  constructor() {
    addIcons({ eyeOutline, eyeOffOutline });
    this.loginForm = this.formBuilder.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(6)]],
      acceptAllOAuth: [false, [Validators.requiredTrue]],
    });
    this.registerForm = this.formBuilder.group(
      {
        email: ['', [Validators.required, Validators.email]],
        firstName: ['', [Validators.required, Validators.minLength(1)]],
        lastName: ['', []],
        password: ['', [Validators.required, Validators.minLength(6)]],
        confirmPassword: ['', [Validators.required]],
        acceptAllOAuth: [false, [Validators.requiredTrue]],
      },
      { validators: passwordMatchValidator }
    );
    this.loginForm.get('acceptAllOAuth')?.valueChanges.subscribe(() => this.updateOAuthAgreements());
    this.registerForm.get('acceptAllOAuth')?.valueChanges.subscribe(() => this.updateOAuthAgreements());
  }

  private updateOAuthAgreements(): void {
    this.oauthAgreementsAccepted =
      this.loginForm.get('acceptAllOAuth')?.value === true || this.registerForm.get('acceptAllOAuth')?.value === true;
    this.cdr.detectChanges();
  }

  ngOnInit(): void {
    this.route.queryParams.subscribe(async (params: Record<string, string>) => {
      if (params['tab'] === 'register') this.mode.set('register');
      if (params['error'] === 'not_registered') {
        this.toastController.create({
          message: 'Сначала зарегистрируйтесь. Используйте вкладку «Регистрация».',
          duration: 4000,
          color: 'warning',
          position: 'top',
        }).then((t) => t.present());
        this.router.navigate([], { relativeTo: this.route, queryParams: { tab: 'register' }, replaceUrl: true });
      }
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
      if (user && localStorage.getItem('auth_token')) {
        this.redirectFromAuthToApp();
      }
      this.cdr.detectChanges();
    });

    this.localAuthService.currentUser$.subscribe((localUser) => {
      this.localUser = localUser;
      if (localUser && localStorage.getItem('auth_token')) {
        this.redirectFromAuthToApp();
      }
      this.cdr.detectChanges();
    });
  }

  /**
   * Увести в чат с экрана входа только если тот же профиль, что ждёт authGuard (GET /users/me).
   * Иначе остаёмся на входе — без бесконечного чат ↔ auth на iOS.
   */
  private redirectFromAuthToApp(): void {
    const path = this.router.url.split('?')[0];
    const onLoginScreen =
      path === '/auth' ||
      path === '/auth/authentication' ||
      path.startsWith('/auth/authentication');
    if (!onLoginScreen || !localStorage.getItem('auth_token')) return;
    if (this.redirectFromAuthInFlight) return;
    this.redirectFromAuthInFlight = true;
    this.enteringApp.set(true);

    const returnUrl =
      this.route.snapshot.queryParamMap.get('returnUrl') ||
      localStorage.getItem('auth_return_url') ||
      '/chat/tabs/chats';

    void this.chatApi.loadMeAfterSync().then((me) => {
      this.redirectFromAuthInFlight = false;
      if (!me) {
        this.enteringApp.set(false);
        this.cdr.markForCheck();
        return;
      }
      if (me.needsRegistration) {
        this.enteringApp.set(false);
        void this.router.navigate(['/auth/complete-registration'], {
          queryParams: { returnUrl },
        });
        return;
      }
      void this.router.navigateByUrl(returnUrl, { replaceUrl: true });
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

  isRegisterFieldInvalid(fieldName: string): boolean {
    const field = this.registerForm.get(fieldName);
    return !!(field && field.invalid && (field.dirty || field.touched));
  }

  getRegisterFieldError(fieldName: string): string {
    const field = this.registerForm.get(fieldName);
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
        message: 'Вход выполнен',
        duration: 2000,
        color: 'success',
        position: 'top',
      });
      await toast.present();
      const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/chat/tabs/chats';
      this.router.navigateByUrl(returnUrl);
    } catch (error: unknown) {
      const msg = (error as { error?: { message?: string } })?.error?.message || 'Ошибка при входе';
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

  async onRegisterSubmit(): Promise<void> {
    if (!this.registerForm.valid) {
      Object.keys(this.registerForm.controls).forEach((k) => this.registerForm.get(k)?.markAsTouched());
      return;
    }
    this.isLoading = true;
    const data = this.registerForm.value;
    const registerData: RegisterRequest = {
      email: data.email,
      password: data.password,
      firstName: (data.firstName || '').trim(),
      lastName: (data.lastName || '').trim(),
    };
    try {
      await this.localAuthService.register(registerData).toPromise();
      const toast = await this.toastController.create({
        message: 'Регистрация успешна',
        duration: 2000,
        color: 'success',
        position: 'top',
      });
      await toast.present();
      const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/chat/tabs/chats';
      this.router.navigateByUrl(returnUrl);
    } catch (error: unknown) {
      const msg = (error as { error?: { message?: string } })?.error?.message || 'Ошибка при регистрации';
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
    localStorage.setItem('auth_oauth_tab', this.mode());
    const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/chat/tabs/chats';
    localStorage.setItem('auth_return_url', returnUrl);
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
    localStorage.setItem('auth_oauth_tab', this.mode());
    const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/chat/tabs/chats';
    localStorage.setItem('auth_return_url', returnUrl);
    this.isLoading = true;
    try {
      await this.authService.signInWithGoogle();
    } finally {
      this.isLoading = false;
    }
  }

  async signOut(): Promise<void> {
    this.isLoading = true;
    this.enteringApp.set(false);
    try {
      await this.authService.clearAllAuthData();
      if (this.localUser) await this.localAuthService.logout();
      this.user = null;
      this.localUser = null;
      if (Capacitor.isNativePlatform()) {
        await this.router.navigateByUrl('/auth/authentication', { replaceUrl: true });
      } else {
        window.location.href = '/auth';
      }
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
