import { Routes } from '@angular/router';
import { authGuard, guestGuard } from '../auth/auth.guard';

export const chatRoutes: Routes = [
  {
    path: 'terms',
    loadComponent: () => import('../legal/terms.page').then((m) => m.TermsPage),
  },
  {
    path: 'privacy',
    loadComponent: () => import('../legal/privacy.page').then((m) => m.PrivacyPage),
  },
  /** Старые ссылки `/chat/user/:u` — открываем профиль в колонке справа (рядом со списком чатов). */
  {
    path: 'user/:username',
    redirectTo: 'tabs/chats/user/:username',
    pathMatch: 'full',
  },
  {
    path: 'invite/:token',
    loadComponent: () => import('../invite/invite.page').then((m) => m.InvitePage),
    canActivate: [authGuard],
  },
  {
    path: 'tabs',
    loadComponent: () => import('../tabs/tabs.page').then((m) => m.TabsPage),
    canActivate: [authGuard],
    children: [
      {
        path: 'chats',
        loadComponent: () => import('../chat-shell/chat-shell.component').then((m) => m.ChatShellComponent),
        children: [
          {
            path: 'user/:username',
            loadComponent: () => import('../user-profile/user-profile.page').then((m) => m.UserProfilePage),
          },
          { path: ':conversationId', loadComponent: () => import('../chat/chat.page').then((m) => m.ChatPage) },
        ],
      },
      {
        path: 'friends',
        redirectTo: 'contacts',
        pathMatch: 'full',
      },
      {
        path: 'contacts',
        loadComponent: () => import('../friends/friends.page').then((m) => m.FriendsPage),
      },
      {
        path: 'groups',
        redirectTo: 'chats',
        pathMatch: 'full',
      },
      {
        path: 'groups/:id',
        loadComponent: () => import('../groups/group.page').then((m) => m.GroupPage),
      },
      {
        path: 'settings',
        loadComponent: () => import('../tabs/tabs-settings.page').then((m) => m.TabsSettingsPage),
      },
      {
        path: 'my-reports',
        loadComponent: () => import('../reports/my-reports.page').then((m) => m.MyReportsPage),
      },
      {
        path: 'saved-messages',
        loadComponent: () =>
          import('../chat/saved-messages.page').then((m) => m.SavedMessagesPage),
      },
    ],
  },
  { path: 'authentication', redirectTo: '/auth', pathMatch: 'full' },
  { path: 'google-callback', redirectTo: '/auth/google-callback', pathMatch: 'full' },
  { path: 'yandex-callback', redirectTo: '/auth/yandex-callback', pathMatch: 'full' },
  { path: 'complete-registration', redirectTo: '/auth/complete-registration', pathMatch: 'full' },
  { path: 'chats', redirectTo: 'tabs/chats', pathMatch: 'full' },
  { path: 'contacts', redirectTo: 'tabs/contacts', pathMatch: 'full' },
  { path: 'friends', redirectTo: 'tabs/contacts', pathMatch: 'full' },
  { path: 'groups', redirectTo: 'tabs/groups', pathMatch: 'full' },
  { path: 'home', redirectTo: 'tabs/chats', pathMatch: 'full' },
  { path: '', redirectTo: 'tabs/chats', pathMatch: 'full' },
];
