import { Component, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular/standalone';
import { ChatApiService } from './services/chat-api.service';
import { CurrentUserService } from './auth/current-user.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  imports: [IonApp, IonRouterOutlet],
})
export class AppComponent {
  private chatApi = inject(ChatApiService);
  private currentUser = inject(CurrentUserService);
  private didSync = false;

  constructor() {
    this.currentUser.currentUser$.subscribe((u) => {
      if (!u || this.didSync) return;
      this.didSync = true;
      this.chatApi.syncMe().subscribe({ error: () => {} });
    });
  }
}
