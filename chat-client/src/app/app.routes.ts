import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'chat',
    loadChildren: () => import('./chat/chat.routes').then((m) => m.chatRoutes),
  },
  {
    path: 'conference',
    loadChildren: () => import('./conference/conference.routes').then((m) => m.conferenceRoutes),
  },
  { path: '', pathMatch: 'full', redirectTo: 'chat' },
  { path: '**', redirectTo: 'chat' },
];
