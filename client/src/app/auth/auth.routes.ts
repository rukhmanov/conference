import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './auth.guard';

export const authRoutes: Routes = [
  {
    path: 'mobile-google-bridge',
    loadComponent: () =>
      import('./mobile-google-bridge.page').then((m) => m.MobileGoogleBridgePage),
  },
  {
    path: 'mobile-yandex-bridge',
    loadComponent: () =>
      import('./mobile-yandex-bridge.page').then((m) => m.MobileYandexBridgePage),
  },
  {
    path: 'authentication',
    loadComponent: () => import('./authentication.page').then((m) => m.AuthenticationPage),
    canActivate: [guestGuard],
  },
  {
    path: 'yandex-callback',
    loadComponent: () => import('./yandex-callback.component').then((m) => m.YandexCallbackComponent),
    canActivate: [guestGuard],
  },
  {
    path: 'google-callback',
    loadComponent: () => import('./google-callback.component').then((m) => m.GoogleCallbackComponent),
    canActivate: [guestGuard],
  },
  {
    path: 'complete-registration',
    loadComponent: () => import('../complete-registration/complete-registration.page').then((m) => m.CompleteRegistrationPage),
    canActivate: [authGuard],
  },
  { path: '', pathMatch: 'full', redirectTo: 'authentication' },
];
