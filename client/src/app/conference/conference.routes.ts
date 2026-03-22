import { Routes } from '@angular/router';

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
