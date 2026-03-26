import { Injectable, inject } from '@angular/core';
import { Observable, map, combineLatest, defer, of, shareReplay } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthService, AuthUser } from './auth.service';
import { LocalAuthService, User as LocalUser } from './local-auth.service';
import { Router } from '@angular/router';
import { ChatApiService } from '../services/chat-api.service';
import { AppIconBadgeService } from '../services/app-icon-badge.service';

export interface CurrentUserInfo {
  displayName: string;
  avatarUrl: string | null;
}

@Injectable({ providedIn: 'root' })
export class CurrentUserService {
  private authService = inject(AuthService);
  private localAuth = inject(LocalAuthService);
  private router = inject(Router);
  private api = inject(ChatApiService);
  private iconBadge = inject(AppIconBadgeService);

  /**
   * Источник "истины" для имени/аватара из БД.
   * Это нужно, потому что локальный/оoauth кэш может содержать устаревшее имя.
   */
  private me$ = defer(() => this.api.getMe()).pipe(
    map((me) => (me ? { displayName: me.displayName, avatarUrl: me.avatarUrl } : null)),
    catchError(() => of(null)),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  /** Текущий пользователь для отображения в хедере (имя + аватар). */
  currentUser$: Observable<CurrentUserInfo | null> = combineLatest([
    this.authService.user$,
    this.localAuth.currentUser$,
    this.me$,
  ]).pipe(
    map(([oauthUser, localUser, me]) => {
      const fromProviders = this.toCurrentUserInfo(oauthUser, localUser);
      if (!me) return fromProviders;

      return {
        displayName: (me.displayName ?? fromProviders?.displayName ?? '').trim() || fromProviders?.displayName || 'Пользователь',
        avatarUrl: me.avatarUrl ?? fromProviders?.avatarUrl ?? null,
      };
    }),
  );

  /** Способ входа: «Яндекс», «Google» или «Email и пароль». Сначала проверяем OAuth. */
  loginMethodLabel$: Observable<string> = combineLatest([
    this.authService.user$,
    this.localAuth.currentUser$,
  ]).pipe(
    map(([oauth, local]) => {
      if (oauth?.provider === 'yandex') return 'Яндекс';
      if (oauth?.provider === 'google') return 'Google';
      if (local) return 'Email и пароль';
      return '';
    })
  );

  /** Email, использованный для входа (локальный, Яндекс default_email или Google). */
  loginEmail$: Observable<string | null> = combineLatest([
    this.authService.user$,
    this.localAuth.currentUser$,
  ]).pipe(
    map(([oauth, local]) => {
      if (local?.email) return local.email;
      if (oauth?.provider === 'yandex' && oauth.yandexUser?.default_email) return oauth.yandexUser.default_email;
      if (oauth?.provider === 'google' && oauth.googleUser?.email) return oauth.googleUser.email;
      return null;
    })
  );

  private toCurrentUserInfo(oauthUser: AuthUser | null, localUser: LocalUser | null): CurrentUserInfo | null {
    if (localUser) {
      return {
        displayName: `${localUser.firstName || ''} ${localUser.lastName || ''}`.trim() || localUser.displayName || localUser.email || 'Пользователь',
        avatarUrl: localUser.avatar && localUser.avatar.trim() ? localUser.avatar : null,
      };
    }
    if (oauthUser?.provider === 'yandex' && oauthUser.yandexUser) {
      const u = oauthUser.yandexUser;
      const avatarUrl = u.default_avatar_id && !u.is_avatar_empty
        ? this.yandexAvatarUrl(u.default_avatar_id)
        : null;
      return {
        displayName: u.display_name || u.real_name || 'Пользователь',
        avatarUrl,
      };
    }
    if (oauthUser?.provider === 'google' && oauthUser.googleUser) {
      const g = oauthUser.googleUser;
      return {
        displayName: g.name || [g.given_name, g.family_name].filter(Boolean).join(' ') || g.email?.split('@')[0] || 'Пользователь',
        avatarUrl: g.picture && g.picture.trim() ? g.picture : null,
      };
    }
    return null;
  }

  private yandexAvatarUrl(avatarId: string): string {
    if (avatarId.startsWith('http')) return avatarId;
    return `https://avatars.yandex.net/get-yapic/${avatarId}/islands-200`;
  }

  /** Есть ли в приложении авторизованный пользователь (OAuth или локальный). */
  hasUser(): boolean {
    return this.authService.getCurrentUser() !== null || this.localAuth.getCurrentUser() !== null;
  }

  /** Синхронное получение URL аватара текущего пользователя (или null). */
  getAvatarUrl(): string | null {
    const local = this.localAuth.getCurrentUser();
    if (local?.avatar?.trim()) return local.avatar.trim();
    const oauth = this.authService.getCurrentUser();
    if (oauth?.provider === 'yandex' && oauth.yandexUser) {
      const u = oauth.yandexUser;
      return u.default_avatar_id && !u.is_avatar_empty ? this.yandexAvatarUrl(u.default_avatar_id) : null;
    }
    if (oauth?.provider === 'google' && oauth.googleUser?.picture?.trim()) {
      return oauth.googleUser.picture!.trim();
    }
    return null;
  }

  /** Синхронное получение имени для подстановки в форму (например, «Ваше имя» в комнате). */
  getDisplayName(): string {
    const local = this.localAuth.getCurrentUser();
    if (local) {
      const name = `${local.firstName || ''} ${local.lastName || ''}`.trim();
      return name || local.displayName || local.email || '';
    }
    const oauth = this.authService.getCurrentUser();
    if (oauth?.provider === 'yandex' && oauth.yandexUser) {
      return oauth.yandexUser.display_name || oauth.yandexUser.real_name || '';
    }
    if (oauth?.provider === 'google' && oauth.googleUser) {
      const g = oauth.googleUser;
      return g.name || [g.given_name, g.family_name].filter(Boolean).join(' ') || g.email?.split('@')[0] || '';
    }
    return '';
  }

  async signOut(): Promise<void> {
    await this.iconBadge.clear();
    await this.authService.clearAllAuthData();
    const local = this.localAuth.getCurrentUser();
    if (local) await this.localAuth.logout();
    this.router.navigate(['/auth']);
  }
}
