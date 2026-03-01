import { inject } from '@angular/core';
import { Router, CanActivateFn, RouterStateSnapshot } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { of } from 'rxjs';
import { AuthService } from './auth.service';
import { LocalAuthService } from './local-auth.service';
import { ChatApiService } from '../services/chat-api.service';

export const authGuard: CanActivateFn = async (_, state: RouterStateSnapshot) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const chatApi = inject(ChatApiService);

  let hasOAuth = authService.getCurrentUser() !== null;
  let hasLocal = localAuth.getCurrentUser() !== null;
  const token = localStorage.getItem('auth_token');

  if (!token && !hasOAuth && !hasLocal) {
    router.navigate(['/auth'], { queryParams: { returnUrl: state.url } });
    return false;
  }

  if (token && !hasOAuth && !hasLocal) {
    await Promise.all([
      authService.validateTokensAndGetUser(),
      localAuth.validateTokenAndGetUser(),
    ]);
  }

  await firstValueFrom(
    chatApi.syncMe().pipe(catchError(() => of(null))),
  ).catch(() => null);

  const me = await firstValueFrom(
    chatApi.getMe().pipe(
      catchError(() => of(null)),
      map((m) => m ?? null),
    ),
  ).catch(() => null);

  if (!me) {
    router.navigate(['/auth'], { queryParams: { returnUrl: state.url } });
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

export const guestGuard: CanActivateFn = (_, state) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const isAuth = authService.getCurrentUser() !== null || localAuth.getCurrentUser() !== null;
  if (isAuth) {
    const q = state.url.indexOf('?');
    const returnUrlRaw = q >= 0 ? new URLSearchParams(state.url.slice(q + 1)).get('returnUrl') : null;
    const returnUrl = returnUrlRaw ? decodeURIComponent(returnUrlRaw) : '/chat/tabs/chats';
    router.navigateByUrl(returnUrl);
    return false;
  }
  return true;
};
