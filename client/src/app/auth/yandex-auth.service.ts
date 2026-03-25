import { Injectable, NgZone } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { BehaviorSubject } from 'rxjs';
import { environment } from '../../environments/environment';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { parseOAuthDeepLinkParams } from './oauth-deep-link.util';

export interface YandexUser {
  id: string;
  login: string;
  display_name: string;
  real_name: string;
  first_name: string;
  last_name: string;
  sex: string;
  default_email: string;
  emails: string[];
  default_avatar_id: string;
  is_avatar_empty: boolean;
  psuid: string;
  roleId?: string;
  role?: { id: string; name: string };
  isActive?: boolean;
  photos?: string[];
}

interface YandexTokenResponse {
  access_token: string;
  refresh_token?: string;
}

@Injectable({ providedIn: 'root' })
export class YandexAuthService {
  private readonly clientId = environment.yandex.clientId;
  private readonly authUrl = environment.yandex.authUrl;
  private readonly tokenUrl = environment.yandex.tokenUrl;
  private readonly userInfoUrl = environment.yandex.userInfoUrl;
  private readonly authApiUrl = environment.authApiUrl;

  private userSubject = new BehaviorSubject<YandexUser | null>(null);
  public user$ = this.userSubject.asObservable();
  private tokenSubject = new BehaviorSubject<string | null>(null);

  constructor(private http: HttpClient, private ngZone: NgZone) {
    const stored = localStorage.getItem('yandex_access_token');
    if (stored) this.tokenSubject.next(stored);
  }

  private getRedirectUri(): string {
    if (Capacitor.isNativePlatform()) return environment.yandex.redirectUri.mobile;
    return typeof window !== 'undefined' ? `${window.location.origin}/auth/yandex-callback` : environment.yandex.redirectUri.web;
  }

  async initiateAuth(): Promise<void> {
    const state = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    localStorage.setItem('yandex_auth_state', state);
    const redirectUri = this.getRedirectUri();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: redirectUri,
      state,
      scope: environment.yandex.scopes,
    });
    const url = `${this.authUrl}?${params.toString()}`;
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url, windowName: '_self', presentationStyle: 'popover' });
    } else {
      window.location.href = url;
    }
  }

  /** Deep link (Parsifal-style): парсинг + закрытие In-App Browser. */
  async handleCallbackFromDeepLink(url: string): Promise<YandexUser | null> {
    if (!Capacitor.isNativePlatform()) return null;
    try {
      const params = parseOAuthDeepLinkParams(url);
      if (params.get('error')) {
        await this.closeInAppBrowser();
        return null;
      }
      const code = params.get('code') || '';
      const state = params.get('state') || '';
      if (!code || !state) {
        await this.closeInAppBrowser();
        return null;
      }
      const user = await this.handleCallback(code, state);
      await this.closeInAppBrowser();
      return user;
    } catch {
      await this.closeInAppBrowser();
      return null;
    }
  }

  private async closeInAppBrowser(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await Browser.close();
    } catch {
      /* уже закрыт */
    }
  }

  async handleCallback(code: string, state: string): Promise<YandexUser | null> {
    const storedState = localStorage.getItem('yandex_auth_state');
    if (state !== storedState) throw new Error('Неверный state параметр');
    const tokenRes = await this.exchangeCodeForToken(code);
    this.tokenSubject.next(tokenRes.access_token);
    localStorage.setItem('yandex_access_token', tokenRes.access_token);
    if (tokenRes.refresh_token) localStorage.setItem('yandex_refresh_token', tokenRes.refresh_token);
    const user = await this.getUserInfo(tokenRes.access_token);
    this.ngZone.run(() => this.userSubject.next(user));
    await this.validateTokenAndGetUser();
    localStorage.removeItem('yandex_auth_state');
    return user;
  }

  private async exchangeCodeForToken(code: string): Promise<YandexTokenResponse> {
    const body = { code, redirectUri: this.getRedirectUri() };
    const res = await this.http.post<YandexTokenResponse>(this.tokenUrl, body, {
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    }).toPromise();
    if (!res) throw new Error('Не удалось получить токен');
    return res;
  }

  private async getUserInfo(accessToken: string): Promise<YandexUser> {
    const res = await this.http.post<YandexUser>(this.userInfoUrl, { accessToken }, {
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    }).toPromise();
    if (!res) throw new Error('Не удалось получить данные пользователя');
    return res;
  }

  async validateTokenAndGetUser(): Promise<YandexUser | null> {
    const token = localStorage.getItem('yandex_access_token');
    if (!token) return null;
    try {
      const response = await this.http.post<any>(`${this.authApiUrl}/auth/yandex/userinfo`, { accessToken: token }).toPromise();
      if (response?.jwtToken) {
        localStorage.setItem('auth_token', response.jwtToken);
        const user: YandexUser = {
          id: response.id,
          default_email: response.default_email,
          first_name: response.first_name,
          last_name: response.last_name,
          display_name: response.display_name,
          default_avatar_id: response.default_avatar_id,
          real_name: response.real_name,
          login: response.login,
          sex: '',
          emails: [response.default_email],
          is_avatar_empty: !response.default_avatar_id,
          psuid: response.id,
          roleId: response.roleId,
          role: response.role,
          isActive: response.isActive !== false,
          photos: response.photos || [],
        };
        this.userSubject.next(user);
        return user;
      }
    } catch (e: any) {
      if (e?.status === 401) {
        const ok = await this.refreshAccessToken();
        if (ok) return this.validateTokenAndGetUser();
      }
      this.signOut();
    }
    return null;
  }

  async refreshAccessToken(): Promise<boolean> {
    const refreshToken = localStorage.getItem('yandex_refresh_token');
    if (!refreshToken) return false;
    try {
      const response = await this.http.post<any>(`${this.authApiUrl}/auth/yandex/refresh`, { refreshToken }).toPromise();
      if (response?.access_token) {
        localStorage.setItem('yandex_access_token', response.access_token);
        this.tokenSubject.next(response.access_token);
        if (response.refresh_token) localStorage.setItem('yandex_refresh_token', response.refresh_token);
        return true;
      }
    } catch {
      this.signOut();
    }
    return false;
  }

  signOut(): void {
    this.userSubject.next(null);
    this.tokenSubject.next(null);
    localStorage.removeItem('yandex_access_token');
    localStorage.removeItem('yandex_refresh_token');
    localStorage.removeItem('yandex_auth_state');
  }

  getCurrentUserValue(): YandexUser | null {
    return this.userSubject.value;
  }
}
