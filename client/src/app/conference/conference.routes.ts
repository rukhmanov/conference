import { Routes } from '@angular/router';
import { authGuard } from '../auth/auth.guard';

export const conferenceRoutes: Routes = [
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
    canActivate: [authGuard],
  },
  { path: 'authentication', redirectTo: '/auth', pathMatch: 'full' },
  { path: 'google-callback', redirectTo: '/auth/google-callback', pathMatch: 'full' },
  { path: 'yandex-callback', redirectTo: '/auth/yandex-callback', pathMatch: 'full' },
  {
    path: '',
    redirectTo: 'home',
    pathMatch: 'full',
  },
];
