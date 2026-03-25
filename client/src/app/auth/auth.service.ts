import { Injectable, NgZone, Injector } from '@angular/core';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { YandexAuthService, YandexUser } from './yandex-auth.service';
import { GoogleAuthService, GoogleUser } from './google-auth.service';
import { LocalAuthService } from './local-auth.service';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';
import { PushRegistrationService } from '../services/push-registration.service';

export interface AuthUser {
  yandexUser?: YandexUser;
  googleUser?: GoogleUser;
  provider: 'yandex' | 'google';
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private userSubject = new BehaviorSubject<AuthUser | null>(null);
  public user$ = this.userSubject.asObservable();

  constructor(
    private ngZone: NgZone,
    private yandexAuthService: YandexAuthService,
    private googleAuthService: GoogleAuthService,
    private http: HttpClient,
    private injector: Injector
  ) {
    this.yandexAuthService.user$.subscribe(() => this.updateUserState());
    this.googleAuthService.user$.subscribe(() => this.updateUserState());
    if (Capacitor.isNativePlatform()) {
      App.addListener('appUrlOpen', (event) => {
        void this.handleNativeDeepLink(event.url);
      });
    }
  }

  /**
   * Закрыть in-app браузер после OAuth — иначе остаётся экран «Возврат в приложение…».
   */
  private async handleNativeDeepLink(rawUrl: string): Promise<void> {
    try {
      const u = new URL(rawUrl);
      if (rawUrl.includes('yandex-callback')) {
        await this.yandexAuthService.handleCallback(
          u.searchParams.get('code') || '',
          u.searchParams.get('state') || ''
        );
      } else if (rawUrl.includes('google-callback')) {
        const token = u.searchParams.get('token');
        if (token) {
          await this.googleAuthService.handleTokenFromBackend(token);
        }
      }
    } catch {
      /* обработчики OAuth сами чистят состояние при ошибке */
    } finally {
      try {
        await Browser.close();
      } catch {
        /* уже закрыт */
      }
    }
  }

  private updateUserState(): void {
    const yandexUser = this.yandexAuthService.getCurrentUserValue();
    const googleUser = this.googleAuthService.getCurrentUserValue();
    this.ngZone.run(() => {
      if (yandexUser) {
        this.userSubject.next({ yandexUser, provider: 'yandex' });
      } else if (googleUser) {
        this.userSubject.next({ googleUser, provider: 'google' });
      } else {
        this.userSubject.next(null);
      }
    });
  }

  async signInWithYandex(): Promise<void> {
    await this.yandexAuthService.initiateAuth();
  }

  async signInWithGoogle(): Promise<void> {
    await this.googleAuthService.initiateAuth();
  }

  async signOut(): Promise<void> {
    const current = this.userSubject.value;
    if (current?.provider === 'yandex') this.yandexAuthService.signOut();
    else if (current?.provider === 'google') this.googleAuthService.signOut();
    this.userSubject.next(null);
    await new Promise((r) => setTimeout(r, 100));
  }

  async clearAllAuthData(): Promise<void> {
    await this.injector.get(PushRegistrationService).unregisterFromBackend();
    await this.signOut();
    localStorage.removeItem('auth_token');
    localStorage.removeItem('yandex_access_token');
    localStorage.removeItem('google_access_token');
    localStorage.removeItem('yandex_auth_state');
    localStorage.removeItem('google_auth_state');
    await new Promise((r) => setTimeout(r, 150));
  }

  getCurrentUser(): AuthUser | null {
    return this.userSubject.value;
  }

  isAuthenticated(): boolean {
    return this.userSubject.value !== null || this.injector.get(LocalAuthService).isAuthenticated();
  }

  async validateTokensAndGetUser(): Promise<AuthUser | null> {
    const jwtToken = localStorage.getItem('auth_token');
    if (!jwtToken) return null;
    try {
      const user = await firstValueFrom(this.http.get<any>(`${environment.authApiUrl}/auth/me`));
      if (user) {
        if (user.authProvider === 'local') {
          this.injector.get(LocalAuthService).setCurrentUserFromResponse(user);
          return null;
        }
        this.updateUserStateFromUser(user);
        return this.userSubject.value;
      }
    } catch {
      const localAuth = this.injector.get(LocalAuthService);
      const u = await localAuth.validateTokenAndGetUser();
      if (u) return null;
    }
    return null;
  }

  private updateUserStateFromUser(user: any): void {
    if (!user) return;
    if (user.authProvider === 'google') {
      const gu: GoogleUser = {
        id: user.id,
        email: user.email,
        name: user.displayName || `${user.firstName || ''} ${user.lastName || ''}`.trim(),
        given_name: user.firstName,
        family_name: user.lastName,
        picture: user.avatar,
        verified_email: true,
        locale: 'ru',
        accessToken: '',
        roleId: user.roleId,
        role: user.role,
        isActive: user.isActive,
        photos: user.photos || [],
      };
      (this.googleAuthService as unknown as { userSubject: { next: (u: GoogleUser | null) => void } }).userSubject.next(gu);
    } else if (user.authProvider === 'yandex') {
      const yu: YandexUser = {
        id: user.id,
        default_email: user.email,
        first_name: user.firstName,
        last_name: user.lastName,
        display_name: user.displayName,
        default_avatar_id: user.avatar || '',
        real_name: user.displayName || `${user.firstName} ${user.lastName}`.trim(),
        login: user.email?.split('@')[0] || '',
        sex: '',
        emails: [user.email],
        is_avatar_empty: !user.avatar,
        psuid: user.id,
        roleId: user.roleId,
        role: user.role,
        isActive: user.isActive,
        photos: user.photos || [],
      };
      (this.yandexAuthService as unknown as { userSubject: { next: (u: YandexUser | null) => void } }).userSubject.next(yu);
    }
    this.updateUserState();
  }

  async tryRefreshToken(): Promise<boolean> {
    const localAuth = this.injector.get(LocalAuthService);
    const localToken = localStorage.getItem('auth_token');
    if (localToken && !this.getCurrentUser() && !localAuth.getCurrentUser()) {
      return localAuth.refreshAccessToken();
    }
    const current = this.userSubject.value;
    if (!current) return false;
    try {
      if (current.provider === 'yandex') return await this.yandexAuthService.refreshAccessToken();
      if (current.provider === 'google') return await this.googleAuthService.refreshAccessToken();
    } catch {}
    return false;
  }
}
