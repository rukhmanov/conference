import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'auth',
    loadChildren: () => import('./auth/auth.routes').then((m) => m.authRoutes),
  },
  {
    path: 'chat',
    loadChildren: () => import('./chat/chat.routes').then((m) => m.chatRoutes),
  },
  {
    path: 'conference',
    loadChildren: () => import('./conference/conference.routes').then((m) => m.conferenceRoutes),
  },
  {
    path: 'user/:username',
    redirectTo: '/chat/tabs/chats/user/:username',
    pathMatch: 'full',
  },
  { path: '', pathMatch: 'full', redirectTo: 'auth' },
  { path: '**', redirectTo: 'auth' },
];
