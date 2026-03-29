import { Injectable, NgZone, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { YandexAuthService, YandexUser } from './yandex-auth.service';
import { GoogleAuthService, GoogleUser } from './google-auth.service';
import { LocalAuthService } from './local-auth.service';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';
import { PushRegistrationService } from '../services/push-registration.service';
import { ConversationListStoreService } from '../services/conversation-list-store.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
import { ChatThreadCacheService } from '../chat/chat-thread-cache.service';
import { CHAT_TAB_SYNC_STORAGE_KEY, ChatSocketService } from '../services/chat-socket.service';
import { ChatApiService } from '../services/chat-api.service';
import { ChatDraftLocalStorageService } from '../services/chat-draft-local-storage.service';
import { ChatAttachmentMediaCacheService } from '../services/chat-attachment-media-cache.service';
import {
  clearChatSessionOwnerUserId,
  readChatSessionOwnerUserId,
  writeChatSessionOwnerUserId,
} from '../chat/chat-session-storage';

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
    private injector: Injector
  ) {
    this.yandexAuthService.user$.subscribe(() => this.updateUserState());
    this.googleAuthService.user$.subscribe(() => this.updateUserState());
    if (Capacitor.isNativePlatform()) {
      App.addListener('appUrlOpen', (event) => {
        void this.onNativeAppUrlOpen(event.url);
      });
    }
  }

  /**
   * Как Parsifal: обработка deep link в Google/Yandex сервисах (включая Browser.close),
   * затем синхронизация и переход в приложение.
   */
  private async onNativeAppUrlOpen(rawUrl: string): Promise<void> {
    let ok = false;
    if (rawUrl.includes('yandex-callback')) {
      const u = await this.yandexAuthService.handleCallbackFromDeepLink(rawUrl);
      ok = u !== null;
    } else if (rawUrl.includes('google-callback')) {
      const u = await this.googleAuthService.handleCallbackFromDeepLink(rawUrl);
      ok = u !== null;
    }
    if (!ok) return;

    await this.validateTokensAndGetUser();
    const returnUrl =
      localStorage.getItem('auth_return_url') || '/chat/tabs/chats';
    localStorage.removeItem('auth_return_url');
    this.ngZone.run(() => {
      void this.injector.get(Router).navigateByUrl(returnUrl);
    });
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
    const persistedUid = readChatSessionOwnerUserId();
    await this.injector.get(PushRegistrationService).unregisterFromBackend();
    this.injector.get(ChatSocketService).connect(null);
    this.injector.get(ChatApiService).resetMeCache();
    this.injector.get(ConversationListStoreService).clear(persistedUid);
    this.injector.get(ContactsDataStoreService).clear(persistedUid);
    this.injector.get(ChatThreadCacheService).clear(persistedUid);
    this.injector.get(ChatDraftLocalStorageService).clearAll();
    if (persistedUid) void this.injector.get(ChatAttachmentMediaCacheService).clearForUser(persistedUid);
    clearChatSessionOwnerUserId();
    await this.signOut();
    localStorage.removeItem('auth_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('current_user');
    localStorage.removeItem('yandex_access_token');
    localStorage.removeItem('google_access_token');
    localStorage.removeItem('yandex_auth_state');
    localStorage.removeItem('google_auth_state');
    try {
      localStorage.removeItem(CHAT_TAB_SYNC_STORAGE_KEY);
    } catch {
      /* приватный режим и т.п. */
    }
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
    const localAuth = this.injector.get(LocalAuthService);
    const user = await localAuth.getAuthMeShared();
    if (!user) {
      await localAuth.validateTokenAndGetUser();
      return null;
    }
    if (user.authProvider === 'local') {
      localAuth.setCurrentUserFromResponse(user);
      return null;
    }
    localAuth.clearLocalStoredUserForOAuthSession();
    this.updateUserStateFromUser(user);
    return this.userSubject.value;
  }

  private updateUserStateFromUser(user: any): void {
    if (!user) return;
    writeChatSessionOwnerUserId(user.id);
    this.injector.get(ChatThreadCacheService).hydrateForUserId(user.id);
    this.injector.get(ConversationListStoreService).hydratePersistedIfNeeded(user.id);
    this.injector.get(ContactsDataStoreService).hydratePersistedIfNeeded(user.id);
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
