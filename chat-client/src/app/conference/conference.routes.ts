import { Routes } from '@angular/router';
import { conferenceAuthGuard, conferenceGuestGuard } from './auth/auth.guard';

export const conferenceRoutes: Routes = [
  {
    path: 'authentication',
    loadComponent: () => import('./auth/authentication.page').then((m) => m.AuthenticationPage),
  },
  {
    path: 'google-callback',
    loadComponent: () => import('./auth/google-callback.component').then((m) => m.GoogleCallbackComponent),
  },
  {
    path: 'yandex-callback',
    loadComponent: () => import('./auth/yandex-callback.component').then((m) => m.YandexCallbackComponent),
  },
  {
    path: 'home',
    loadComponent: () => import('./home/home.page').then((m) => m.HomePage),
  },
  {
    path: 'user/:username',
    loadComponent: () => import('./user-profile/user-profile-redirect.page').then((m) => m.UserProfileRedirectPage),
  },
  {
    path: 'room',
    redirectTo: 'home',
    pathMatch: 'full',
  },
  {
    path: 'room/:roomId',
    loadComponent: () => import('./room/room.page').then((m) => m.RoomPage),
  },
  {
    path: '',
    redirectTo: 'home',
    pathMatch: 'full',
  },
];
