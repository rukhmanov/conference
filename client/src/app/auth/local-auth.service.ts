import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, BehaviorSubject, firstValueFrom } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import { ConversationListStoreService } from '../services/conversation-list-store.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
import { ChatApiService } from '../services/chat-api.service';
import { ChatThreadCacheService } from '../chat/chat-thread-cache.service';
import { CHAT_TAB_SYNC_STORAGE_KEY, ChatSocketService } from '../services/chat-socket.service';
import { ChatDraftLocalStorageService } from '../services/chat-draft-local-storage.service';
import { ChatAttachmentMediaCacheService } from '../services/chat-attachment-media-cache.service';
import {
  clearChatSessionOwnerUserId,
  readChatSessionOwnerUserId,
  writeChatSessionOwnerUserId,
} from '../chat/chat-session-storage';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

export interface AuthResponse {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    displayName?: string;
    avatar?: string;
    provider?: string;
  };
  token: string;
  refreshToken?: string;
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName?: string;
  avatar?: string;
  photos?: string[];
  provider?: string;
  role?: { id: string; name: string };
}

/** Ответ `GET /auth/me` (провайдер приходит с бэкенда). */
export type AuthMeUser = User & { authProvider?: string };

@Injectable({ providedIn: 'root' })
export class LocalAuthService {
  private readonly apiUrl = environment.authApiUrl + '/auth';
  private currentUserSubject = new BehaviorSubject<User | null>(null);
  public currentUser$ = this.currentUserSubject.asObservable();
  /** Схлопывает параллельные вызовы `GET /auth/me` (guard + AuthService). */
  private authMeInflight: Promise<AuthMeUser | null> | null = null;

  constructor(
    private http: HttpClient,
    private conversationListStore: ConversationListStoreService,
    private contactsDataStore: ContactsDataStoreService,
    private chatApi: ChatApiService,
    private chatSocket: ChatSocketService,
    private chatThreadCache: ChatThreadCacheService,
    private chatDraftStorage: ChatDraftLocalStorageService,
    private attachmentMediaCache: ChatAttachmentMediaCacheService,
  ) {
    this.loadStoredUser();
  }

  login(loginData: LoginRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiUrl}/login`, loginData).pipe(
      tap((response) => {
        this.setCurrentUser(response.user, response.token, response.refreshToken);
      })
    );
  }

  register(registerData: RegisterRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiUrl}/register`, registerData).pipe(
      tap((response) => {
        this.setCurrentUser(response.user, response.token, response.refreshToken);
      })
    );
  }

  async refreshAccessToken(): Promise<boolean> {
    const refreshToken = localStorage.getItem('refresh_token');
    if (!refreshToken) return false;
    try {
      const response = await firstValueFrom(
        this.http.post<{ token: string; refreshToken: string }>(`${this.apiUrl}/refresh`, {
          refreshToken,
        })
      );
      if (response?.token) {
        localStorage.setItem('auth_token', response.token);
        if (response.refreshToken) {
          localStorage.setItem('refresh_token', response.refreshToken);
        }
        return true;
      }
    } catch {
      this.logout();
    }
    return false;
  }

  async logout(): Promise<void> {
    this.authMeInflight = null;
    this.chatSocket.connect(null);
    this.chatApi.resetMeCache();
    const persistedUid = readChatSessionOwnerUserId();
    this.conversationListStore.clear(persistedUid);
    this.contactsDataStore.clear(persistedUid);
    this.chatThreadCache.clear(persistedUid);
    this.chatDraftStorage.clearAll();
    if (persistedUid) void this.attachmentMediaCache.clearForUser(persistedUid);
    clearChatSessionOwnerUserId();
    localStorage.removeItem('auth_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('current_user');
    try {
      localStorage.removeItem(CHAT_TAB_SYNC_STORAGE_KEY);
    } catch {
      /* приватный режим и т.п. */
    }
    this.currentUserSubject.next(null);
    await new Promise((r) => setTimeout(r, 100));
  }

  getCurrentUser(): User | null {
    return this.currentUserSubject.value;
  }

  isAuthenticated(): boolean {
    return this.getCurrentUser() !== null;
  }

  private setCurrentUser(user: User, token: string, refreshToken?: string): void {
    localStorage.setItem('auth_token', token);
    if (refreshToken) localStorage.setItem('refresh_token', refreshToken);
    localStorage.setItem('current_user', JSON.stringify(user));
    writeChatSessionOwnerUserId(user.id);
    this.chatThreadCache.hydrateForUserId(user.id);
    this.conversationListStore.hydratePersistedIfNeeded(user.id);
    this.contactsDataStore.hydratePersistedIfNeeded(user.id);
    this.currentUserSubject.next(user);
  }

  /**
   * Один сетевой `GET /auth/me` на короткое окно: несколько подписчиков получают один ответ.
   */
  getAuthMeShared(): Promise<AuthMeUser | null> {
    if (!localStorage.getItem('auth_token')) return Promise.resolve(null);
    this.authMeInflight ??= firstValueFrom(this.http.get<AuthMeUser>(`${environment.authApiUrl}/auth/me`))
      .then((u) => u ?? null)
      .catch(() => null)
      .finally(() => {
        this.authMeInflight = null;
      });
    return this.authMeInflight;
  }

  /** Сбросить кеш «текущего пользователя» из localStorage OAuth-сессии (остаётся только OAuth state в AuthService). */
  clearLocalStoredUserForOAuthSession(): void {
    this.currentUserSubject.next(null);
    localStorage.removeItem('current_user');
  }

  async validateTokenAndGetUser(): Promise<User | null> {
    const token = localStorage.getItem('auth_token');
    if (!token) return null;
    const user = await this.getAuthMeShared();
    if (!user) {
      this.logout();
      return null;
    }
    if (user.authProvider === 'local') {
      this.setCurrentUserFromResponse(user);
      return user;
    }
    this.clearLocalStoredUserForOAuthSession();
    return null;
  }

  /** Восстановить состояние пользователя из ответа /auth/me (для authGuard и validateTokensAndGetUser). */
  setCurrentUserFromResponse(user: User): void {
    writeChatSessionOwnerUserId(user.id);
    this.chatThreadCache.hydrateForUserId(user.id);
    this.conversationListStore.hydratePersistedIfNeeded(user.id);
    this.contactsDataStore.hydratePersistedIfNeeded(user.id);
    this.currentUserSubject.next(user);
    localStorage.setItem('current_user', JSON.stringify(user));
  }

  private loadStoredUser(): void {
    const storedUser = localStorage.getItem('current_user');
    const storedToken = localStorage.getItem('auth_token');
    if (storedUser && storedToken) {
      try {
        const parsed = JSON.parse(storedUser) as User & { authProvider?: string };
        if (parsed.authProvider && parsed.authProvider !== 'local') {
          localStorage.removeItem('current_user');
          return;
        }
        writeChatSessionOwnerUserId(parsed.id);
        this.chatThreadCache.hydrateForUserId(parsed.id);
        this.conversationListStore.hydratePersistedIfNeeded(parsed.id);
        this.contactsDataStore.hydratePersistedIfNeeded(parsed.id);
        this.currentUserSubject.next(parsed);
        // `current_user` в localStorage обновляется только при логине.
        // Поэтому после изменения имени в БД/перезагрузки нужна синхронизация из /users/me.
        void this.refreshFromUsersMe(parsed).catch(() => {});
      } catch {
        this.logout();
      }
    }
  }

  private async refreshFromUsersMe(fallback: User & { authProvider?: string }): Promise<void> {
    try {
      const me = await firstValueFrom(this.chatApi.getMe());
      if (!me) return;

      const name = (me.displayName ?? '').trim();
      const parts = name ? name.split(/\s+/) : [];
      const firstName = (parts[0] ?? fallback.firstName ?? '').toString();
      const lastName = (parts.slice(1).join(' ') ?? fallback.lastName ?? '').toString();

      const updated: User & { authProvider?: string } = {
        ...fallback,
        id: me.id ?? fallback.id,
        email: me.email ?? fallback.email,
        firstName,
        lastName,
        displayName: name || fallback.displayName,
        avatar: me.avatarUrl ?? fallback.avatar,
      };

      writeChatSessionOwnerUserId(updated.id);
      this.currentUserSubject.next(updated as User);
      localStorage.setItem('current_user', JSON.stringify(updated));
    } catch {
      // Игнорируем: если токен невалидный или эндпоинт недоступен,
      // показываем то, что лежит в localStorage.
    }
  }
}
