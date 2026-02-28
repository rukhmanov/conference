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
    router.navigate(['/chat/authentication']);
    return false;
  }

  if (token && !hasOAuth && !hasLocal) {
    await Promise.all([
      authService.validateTokensAndGetUser(),
      localAuth.validateTokenAndGetUser(),
    ]);
  }

  // Сначала sync, чтобы пользователь был в БД чата (после OAuth мог ещё не быть)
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
    router.navigate(['/chat/authentication']);
    return false;
  }

  const onCompleteRegistration = state.url.includes('complete-registration');
  if (me.needsRegistration && !onCompleteRegistration) {
    router.navigate(['/chat/complete-registration']);
    return false;
  }
  if (!me.needsRegistration && onCompleteRegistration) {
    router.navigate(['/chat/tabs/chats']);
    return false;
  }
  return true;
};

export const guestGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const isAuth = authService.getCurrentUser() !== null || localAuth.getCurrentUser() !== null;
  if (isAuth) {
    router.navigate(['/chat/tabs/chats']);
    return false;
  }
  return true;
};
