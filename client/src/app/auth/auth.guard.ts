import { inject } from '@angular/core';
import { Router, CanActivateFn, RouterStateSnapshot } from '@angular/router';
import { AuthService } from './auth.service';
import { LocalAuthService } from './local-auth.service';
import { ChatApiService } from '../services/chat-api.service';

export const authGuard: CanActivateFn = async (_, state: RouterStateSnapshot) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const chatApi = inject(ChatApiService);

  const token = localStorage.getItem('auth_token');
  // После F5 в памяти может быть пользователь из localStorage — всё равно проверяем JWT,
  // иначе «пустой» токен не сбросит сессию до запросов в чат.
  if (token) {
    await Promise.all([
      authService.validateTokensAndGetUser(),
      localAuth.validateTokenAndGetUser(),
    ]);
  }

  const hasOAuth = authService.getCurrentUser() !== null;
  const hasLocal = localAuth.getCurrentUser() !== null;
  const tokenAfter = localStorage.getItem('auth_token');

  if (!tokenAfter && !hasOAuth && !hasLocal) {
    router.navigate(['/auth', 'authentication'], {
      queryParams: { returnUrl: state.url },
    });
    return false;
  }

  const me = await chatApi.loadMeAfterSync();

  if (!me) {
    router.navigate(['/auth', 'authentication'], {
      queryParams: { returnUrl: state.url },
    });
    return false;
  }

  const onCompleteRegistration = state.url.includes('complete-registration');
  if (me.needsRegistration && !onCompleteRegistration) {
    router.navigate(['/auth/complete-registration'], { queryParams: { returnUrl: state.url } });
    return false;
  }
  if (!me.needsRegistration && onCompleteRegistration) {
    const match = state.url.match(/returnUrl=([^&]+)/);
    const returnUrl = match ? decodeURIComponent(match[1]) : '/chat/tabs/chats';
    router.navigateByUrl(returnUrl);
    return false;
  }
  return true;
};

export const guestGuard: CanActivateFn = async (_, state) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const chatApi = inject(ChatApiService);
  const token = localStorage.getItem('auth_token');
  if (token) {
    await Promise.all([
      authService.validateTokensAndGetUser(),
      localAuth.validateTokenAndGetUser(),
    ]);
  }
  const hasOAuth = authService.getCurrentUser() !== null;
  const hasLocal = localAuth.getCurrentUser() !== null;
  const tokenAfter = localStorage.getItem('auth_token');
  if (!tokenAfter && !hasOAuth && !hasLocal) {
    return true;
  }

  const q = state.url.indexOf('?');
  const returnUrlRaw = q >= 0 ? new URLSearchParams(state.url.slice(q + 1)).get('returnUrl') : null;
  const returnUrl = returnUrlRaw ? decodeURIComponent(returnUrlRaw) : '/chat/tabs/chats';

  const me = await chatApi.loadMeAfterSync();
  if (!me) {
    return true;
  }
  if (me.needsRegistration) {
    router.navigate(['/auth/complete-registration'], {
      queryParams: { returnUrl },
    });
    return false;
  }
  router.navigateByUrl(returnUrl);
  return false;
};
