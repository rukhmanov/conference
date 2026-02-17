import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './auth/auth.guard';

export const routes: Routes = [
  {
    path: 'authentication',
    loadComponent: () => import('./auth/authentication.page').then((m) => m.AuthenticationPage),
    canActivate: [guestGuard],
  },
  {
    path: 'google-callback',
    loadComponent: () => import('./auth/google-callback.component').then((m) => m.GoogleCallbackComponent),
    canActivate: [guestGuard],
  },
  {
    path: 'yandex-callback',
    loadComponent: () => import('./auth/yandex-callback.component').then((m) => m.YandexCallbackComponent),
    canActivate: [guestGuard],
  },
  {
    path: 'chats',
    loadComponent: () => import('./home/home.page').then((m) => m.HomePage),
    canActivate: [authGuard],
  },
  {
    path: 'chats/:conversationId',
    loadComponent: () => import('./chat/chat.page').then((m) => m.ChatPage),
    canActivate: [authGuard],
  },
  {
    path: 'friends',
    loadComponent: () => import('./friends/friends.page').then((m) => m.FriendsPage),
    canActivate: [authGuard],
  },
  {
    path: 'groups',
    loadComponent: () => import('./groups/groups.page').then((m) => m.GroupsPage),
    canActivate: [authGuard],
    pathMatch: 'full',
  },
  {
    path: 'groups/:id',
    loadComponent: () => import('./groups/group.page').then((m) => m.GroupPage),
    canActivate: [authGuard],
  },
  {
    path: 'home',
    redirectTo: 'chats',
    pathMatch: 'full',
  },
  {
    path: '',
    redirectTo: 'chats',
    pathMatch: 'full',
  },
];
