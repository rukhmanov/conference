import { Injectable, NgZone } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { parseOAuthDeepLinkParams } from './oauth-deep-link.util';

export interface GoogleUser {
  id: string;
  email: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
  verified_email?: boolean;
  locale?: string;
  accessToken?: string;
  roleId?: string;
  role?: { id: string; name: string };
  isActive?: boolean;
  photos?: string[];
}

interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
}

@Injectable({ providedIn: 'root' })
export class GoogleAuthService {
  private readonly clientId = environment.google.clientId;
  private readonly authUrl = environment.google.authUrl;
  private readonly tokenUrl = environment.google.tokenUrl;
  private readonly userInfoUrl = environment.google.userInfoUrl;
  private readonly authApiUrl = environment.authApiUrl;

  private userSubject = new BehaviorSubject<GoogleUser | null>(null);
  public user$ = this.userSubject.asObservable();

  constructor(private http: HttpClient, private ngZone: NgZone) {
    const stored = localStorage.getItem('google_access_token');
    if (stored) this.tokenSubject.next(stored);
  }

  private tokenSubject = new BehaviorSubject<string | null>(null);

  private getRedirectUri(): string {
    if (Capacitor.isNativePlatform()) {
      return (
        environment.google.redirectUri.ios ||
        `${environment.authApiUrl.replace('/api', '')}/api/auth/google/mobile-callback`
      );
    }
    return typeof window !== 'undefined' ? `${window.location.origin}/auth/google-callback` : environment.google.redirectUri.web;
  }

  async initiateAuth(): Promise<void> {
    const state = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    localStorage.setItem('google_auth_state', state);
    const redirectUri = this.getRedirectUri();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: redirectUri,
      state,
      scope: environment.google.scopes,
      access_type: 'offline',
      prompt: 'consent',
    });
    const url = `${this.authUrl}?${params.toString()}`;
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url, windowName: '_self', presentationStyle: 'popover' });
    } else {
      window.location.href = url;
    }
  }

  /**
   * Deep link с нативного приложения (как в Parsifal): устойчивый парсинг dialogium://…
   * и закрытие In-App Browser после обработки.
   */
  async handleCallbackFromDeepLink(url: string): Promise<GoogleUser | null> {
    if (!Capacitor.isNativePlatform()) return null;
    try {
      const params = parseOAuthDeepLinkParams(url);
      const error = params.get('error');
      if (error) {
        await this.closeInAppBrowser();
        return null;
      }
      const token = params.get('token');
      if (token) {
        const user = await this.handleTokenFromBackend(token);
        if (user) {
          await this.closeInAppBrowser();
          return user;
        }
        await this.closeInAppBrowser();
        return null;
      }
      const code = params.get('code');
      const state = params.get('state');
      if (code && state) {
        const user = await this.handleCallback(code, state);
        await this.closeInAppBrowser();
        return user;
      }
      await this.closeInAppBrowser();
      return null;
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

  async handleCallback(code: string, state: string): Promise<GoogleUser | null> {
    const storedState = localStorage.getItem('google_auth_state');
    if (state !== storedState) throw new Error('Неверный state параметр');
    const tokenRes = await this.exchangeCodeForToken(code);
    this.tokenSubject.next(tokenRes.access_token);
    localStorage.setItem('google_access_token', tokenRes.access_token);
    if (tokenRes.refresh_token) localStorage.setItem('google_refresh_token', tokenRes.refresh_token);
    const user = await this.getUserInfo(tokenRes.access_token);
    this.ngZone.run(() => this.userSubject.next(user));
    await this.validateTokenAndGetUser();
    localStorage.removeItem('google_auth_state');
    return user;
  }

  async handleTokenFromBackend(jwtToken: string): Promise<GoogleUser | null> {
    localStorage.setItem('auth_token', jwtToken);
    let userInfo: any;
    try {
      userInfo = await firstValueFrom(
        this.http.get<any>(`${this.authApiUrl}/auth/me`),
      );
    } catch {
      return null;
    }
    if (!userInfo || userInfo.authProvider !== 'google') return null;
    const user: GoogleUser = {
      id: userInfo.id,
      email: userInfo.email,
      name: userInfo.displayName || [userInfo.firstName, userInfo.lastName].filter(Boolean).join(' ') || userInfo.email?.split('@')[0] || 'User',
      given_name: userInfo.firstName,
      family_name: userInfo.lastName,
      picture: userInfo.avatar,
      verified_email: true,
      locale: 'ru',
      accessToken: localStorage.getItem('google_access_token') || '',
      roleId: userInfo.roleId,
      role: userInfo.role,
      isActive: userInfo.isActive !== false,
      photos: userInfo.photos || [],
    };
    this.ngZone.run(() => this.userSubject.next(user));
    return user;
  }

  private async exchangeCodeForToken(code: string): Promise<GoogleTokenResponse> {
    const body = { code, redirectUri: this.getRedirectUri() };
    const res = await this.http.post<GoogleTokenResponse>(this.tokenUrl, body, {
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    }).toPromise();
    if (!res) throw new Error('Не удалось получить токен');
    return res;
  }

  private async getUserInfo(accessToken: string): Promise<GoogleUser> {
    const res = await this.http.post<GoogleUser>(this.userInfoUrl, { accessToken }, {
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    }).toPromise();
    if (!res) throw new Error('Не удалось получить данные пользователя');
    return res;
  }

  async validateTokenAndGetUser(): Promise<GoogleUser | null> {
    const token = localStorage.getItem('google_access_token');
    if (!token) return null;
    try {
      const response = await this.http.post<any>(`${this.authApiUrl}/auth/google/userinfo`, { accessToken: token }).toPromise();
      if (response?.jwtToken) {
        localStorage.setItem('auth_token', response.jwtToken);
        const user: GoogleUser = {
          id: response.id,
          email: response.email,
          name: response.name,
          given_name: response.given_name,
          family_name: response.family_name,
          picture: response.picture,
          verified_email: response.verified_email,
          locale: response.locale,
          accessToken: token,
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
    const refreshToken = localStorage.getItem('google_refresh_token');
    if (!refreshToken) return false;
    try {
      const response = await this.http.post<any>(`${this.authApiUrl}/auth/google/refresh`, { refreshToken }).toPromise();
      if (response?.access_token) {
        localStorage.setItem('google_access_token', response.access_token);
        this.tokenSubject.next(response.access_token);
        if (response.refresh_token) localStorage.setItem('google_refresh_token', response.refresh_token);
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
    localStorage.removeItem('google_access_token');
    localStorage.removeItem('google_refresh_token');
    localStorage.removeItem('google_auth_state');
  }

  getCurrentUserValue(): GoogleUser | null {
    return this.userSubject.value;
  }
}
