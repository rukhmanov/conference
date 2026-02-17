import { inject } from '@angular/core';
import { Router, CanActivateFn } from '@angular/router';
import { AuthService } from './auth.service';
import { LocalAuthService } from './local-auth.service';

export const authGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);

  let hasOAuth = authService.getCurrentUser() !== null;
  let hasLocal = localAuth.getCurrentUser() !== null;
  const token = localStorage.getItem('auth_token');

  if (token && !hasOAuth && !hasLocal) {
    await Promise.all([
      authService.validateTokensAndGetUser(),
      localAuth.validateTokenAndGetUser(),
    ]);
    hasOAuth = authService.getCurrentUser() !== null;
    hasLocal = localAuth.getCurrentUser() !== null;
  }

  if (token || hasOAuth || hasLocal) return true;
  router.navigate(['/authentication']);
  return false;
};

export const guestGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const isAuth = authService.getCurrentUser() !== null || localAuth.getCurrentUser() !== null;
  if (isAuth) {
    router.navigate(['/tabs/chats']);
    return false;
  }
  return true;
};
